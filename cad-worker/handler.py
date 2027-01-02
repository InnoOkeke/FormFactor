"""
FormFactor Isolated CAD Worker Entrypoint.

Supports:
1. AWS Lambda Container Image handler (`lambda_handler`) — uploads versioned STEP/STL/3MF/GLB/PY
   artifacts to Amazon S3 under `users/{owner_id}/designs/{design_id}/v{version_number}/...`.
2. Local HTTP microservice mode (`python handler.py --serve`) for rapid local development.
"""

from __future__ import annotations

import base64
import hmac
import json
import os
import tempfile
from pathlib import Path
from typing import Any

import boto3

from cad_ir.schema import CadIrDocument
from engine.builder import build_and_export
from engine.sandbox import build_and_export_from_script
from engine.validator import validate_build


def process_cad_job(payload: dict[str, Any]) -> dict[str, Any]:
    """Validate CAD IR or AST-sandboxed CadQuery v3 script, build B-Rep solids, run DFM, and upload/return artifacts."""
    cadquery_script: str | None = payload.get("cadquery_script")
    owner_id: str | None = payload.get("owner_id")
    design_id: str | None = payload.get("design_id")
    version_number: int = int(payload.get("version_number", 1))
    stl_tolerance: float = float(payload.get("stl_tolerance", 0.05))
    include_dxf: bool = bool(payload.get("include_dxf", False))
    s3_bucket: str | None = payload.get("s3_bucket") or os.environ.get("BUCKET_NAME")
    s3_region: str = payload.get("s3_region") or os.environ.get("BUCKET_REGION") or os.environ.get("AWS_REGION", "eu-north-1")
    inline_preview: bool = bool(payload.get("inline_preview", False))

    with tempfile.TemporaryDirectory(prefix="formfactor_cad_") as tmp:
        if cadquery_script:
            build_res = build_and_export_from_script(
                source=cadquery_script,
                output_dir=Path(tmp),
                product_name=str(payload.get("product_name") or "FormFactor Assembly"),
                category=str(payload.get("category") or "parametric_product"),
                manufacturing_process=str(payload.get("manufacturing_process") or "fdm"),
                profile_code=str(payload.get("profile_code") or "fdm_large_300"),
                display_units=str(payload.get("display_units") or "mm"),
                stl_tolerance=stl_tolerance,
                include_dxf=include_dxf,
            )
        else:
            doc = CadIrDocument.model_validate(payload["cad_ir"])
            build_res = build_and_export(
                doc=doc,
                output_dir=Path(tmp),
                stl_tolerance=stl_tolerance,
                include_dxf=include_dxf,
            )
        validation_report = validate_build(build_res)

        uploaded_files: list[dict[str, Any]] = []
        s3_client = boto3.client("s3", region_name=s3_region) if (s3_bucket and owner_id and design_id) else None

        for art in build_res.artifacts:
            s3_key = (
                f"users/{owner_id}/designs/{design_id}/v{version_number}/{art.filename}"
                if (owner_id and design_id)
                else art.filename
            )
            if s3_client and s3_bucket:
                s3_client.upload_file(
                    str(art.local_path),
                    s3_bucket,
                    s3_key,
                    ExtraArgs={"ContentType": art.content_type},
                )
            entry: dict[str, Any] = {
                "format": art.format,
                "filename": art.filename,
                "s3_bucket": s3_bucket,
                "s3_key": s3_key if s3_bucket else None,
                "content_type": art.content_type,
                "byte_size": art.byte_size,
                "sha256_checksum": art.sha256,
                "roundtrip_verified": art.roundtrip_verified,
            }
            # Optional base64 return for local non-S3 testing or immediate GLB/PY delivery
            if inline_preview and art.format in ("glb", "py", "step", "stl"):
                entry["base64_data"] = base64.b64encode(art.local_path.read_bytes()).decode("ascii")
            uploaded_files.append(entry)

        components_meta = [
            {
                "stable_component_key": bc.component.component_key,
                "name": bc.component.name,
                "material_code": bc.component.material_code,
                "color_hex": bc.component.color_hex,
                "dimensions_mm": {
                    "x": bc.bbox_mm[0],
                    "y": bc.bbox_mm[1],
                    "z": bc.bbox_mm[2],
                },
                "bbox_min_mm": list(bc.bbox_min_mm),
                "bbox_max_mm": list(bc.bbox_max_mm),
                "volume_cm3": bc.volume_cm3,
                "mass_g": bc.mass_g,
                "warnings": bc.operation_warnings,
            }
            for bc in build_res.components
        ]

        return {
            "ok": True,
            "engine_mode": "cadquery_v3" if cadquery_script else "cad_ir",
            "cad_ir": build_res.doc.model_dump(),
            "bounding_box_mm": {
                "x": build_res.total_bbox_mm[0],
                "y": build_res.total_bbox_mm[1],
                "z": build_res.total_bbox_mm[2],
            },
            "estimated_volume_cm3": build_res.total_volume_cm3,
            "estimated_mass_g": build_res.total_mass_g,
            "step_roundtrip_verified": build_res.step_roundtrip_verified,
            "components": components_meta,
            "validation_report": validation_report,
            "files": uploaded_files,
        }


def _verify_function_url_auth(event: dict[str, Any]) -> bool:
    """Verify constant-time Bearer auth when invoked via Lambda Function URL."""
    expected_token = os.environ.get("CAD_WORKER_AUTH_TOKEN", "").strip()
    if not expected_token:
        return True
    raw_headers = event.get("headers") or {}
    headers = {str(k).lower(): str(v) for k, v in raw_headers.items()}
    auth_header = headers.get("authorization", "")
    if not auth_header.startswith("Bearer "):
        return False
    provided = auth_header[7:].strip()
    return hmac.compare_digest(provided, expected_token)


def lambda_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """AWS Lambda entrypoint supporting direct Invoke and authenticated Lambda Function URLs."""
    is_http = isinstance(event, dict) and "requestContext" in event
    if is_http and not _verify_function_url_auth(event):
        return {
            "statusCode": 401,
            "headers": {"Content-Type": "application/json"},
            "body": json.dumps({"ok": False, "error": "Unauthorized"}),
        }

    try:
        body = event.get("body") if isinstance(event, dict) and "body" in event else event
        if isinstance(body, str):
            if is_http and event.get("isBase64Encoded"):
                body = base64.b64decode(body).decode("utf-8")
            body = json.loads(body)
        result = process_cad_job(body)
        if is_http:
            return {
                "statusCode": 200,
                "headers": {"Content-Type": "application/json"},
                "body": json.dumps(result),
            }
        return result
    except Exception as exc:
        err_payload = {"ok": False, "error": str(exc)}
        if is_http:
            return {
                "statusCode": 400,
                "headers": {"Content-Type": "application/json"},
                "body": json.dumps(err_payload),
            }
        return err_payload


if __name__ == "__main__":
    import argparse
    from http.server import BaseHTTPRequestHandler, HTTPServer

    parser = argparse.ArgumentParser(description="FormFactor CAD Worker")
    parser.add_argument("--serve", action="store_true", help="Run local HTTP CAD worker")
    parser.add_argument("--port", type=int, default=8081)
    args = parser.parse_args()

    if args.serve:
        class _Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length)
                try:
                    data = json.loads(raw.decode("utf-8"))
                    out = process_cad_job(data)
                    status = 200
                except Exception as exc:
                    out = {"ok": False, "error": str(exc)}
                    status = 400
                resp = json.dumps(out).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

        print(f"FormFactor CAD Worker listening on http://127.0.0.1:{args.port}")
        HTTPServer(("127.0.0.1", args.port), _Handler).serve_forever()
