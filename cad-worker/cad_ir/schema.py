"""
FormFactor CAD Intermediate Representation (IR) v1.0.0 — Python Pydantic Mirror.

Strict security boundary:
- Only allowlisted geometric operations declared in this module can execute.
- Untrusted LLM-generated Python code is NEVER executed.
- All internal dimensions are explicitly in millimeters (mm) and angles in degrees (deg).
"""

from __future__ import annotations

from typing import Annotated, Literal, Optional, Union
from pydantic import BaseModel, Field

CAD_IR_SCHEMA_VERSION = "1.0.0"

MaterialCode = Literal[
    "pla",
    "petg",
    "abs",
    "asa",
    "nylon_pa12",
    "tpu_95a",
    "sla_resin_standard",
    "al_6061_t6",
    "ss_304",
    "mild_steel_a36",
    "brass_c360",
    "copper_c110",
    "wood_birch_ply",
    "acrylic_pmma",
    "carbon_fiber_epoxy",
]

Axis = Literal["X", "Y", "Z"]
Plane = Literal["XY", "XZ", "YZ"]
FaceSelector = Literal["+Z", "-Z", "+X", "-X", "+Y", "-Y", "none"]
EdgeSelector = Literal["all", "vertical", "top", "bottom"]

Vec3 = tuple[float, float, float]
Point2D = tuple[float, float]


class NumericParameter(BaseModel):
    key: str = Field(pattern=r"^[a-z][a-z0-9_]{1,40}$")
    label: str = Field(min_length=1, max_length=80)
    value: float
    unit: Literal["mm", "deg", "count"]
    min: float
    max: float
    step: float = Field(gt=0)
    description: Optional[str] = Field(default=None, max_length=240)


class BoxOp(BaseModel):
    op: Literal["box"]
    width_mm: float = Field(gt=0, le=2000)
    depth_mm: float = Field(gt=0, le=2000)
    height_mm: float = Field(gt=0, le=2000)
    centered: bool = True
    offset_mm: Vec3 = (0.0, 0.0, 0.0)


class CylinderOp(BaseModel):
    op: Literal["cylinder"]
    radius_mm: float = Field(gt=0, le=1000)
    height_mm: float = Field(gt=0, le=2000)
    axis: Axis = "Z"
    centered: bool = True
    offset_mm: Vec3 = (0.0, 0.0, 0.0)


class ConeOp(BaseModel):
    op: Literal["cone"]
    bottom_radius_mm: float = Field(gt=0, le=1000)
    top_radius_mm: float = Field(ge=0, le=1000)
    height_mm: float = Field(gt=0, le=2000)
    offset_mm: Vec3 = (0.0, 0.0, 0.0)


class SphereOp(BaseModel):
    op: Literal["sphere"]
    radius_mm: float = Field(gt=0, le=1000)
    offset_mm: Vec3 = (0.0, 0.0, 0.0)


class ExtrudePolygonOp(BaseModel):
    op: Literal["extrude_polygon"]
    plane: Plane = "XY"
    points_2d_mm: list[Point2D] = Field(min_length=3, max_length=64)
    height_mm: float = Field(gt=0, le=2000)
    centered: bool = False
    offset_mm: Vec3 = (0.0, 0.0, 0.0)


class ExtrudeSplineOp(BaseModel):
    op: Literal["extrude_spline"]
    plane: Plane = "XY"
    points_2d_mm: list[Point2D] = Field(min_length=3, max_length=64)
    height_mm: float = Field(gt=0, le=2000)
    centered: bool = True
    offset_mm: Vec3 = (0.0, 0.0, 0.0)


class LoftSection(BaseModel):
    offset_mm: float = Field(ge=-1000, le=1000)
    points_2d_mm: list[Point2D] = Field(min_length=3, max_length=48)
    smooth: bool = True


class LoftSectionsOp(BaseModel):
    op: Literal["loft_sections"]
    axis: Axis = "Z"
    ruled: bool = False
    sections: list[LoftSection] = Field(min_length=2, max_length=12)
    offset_mm: Vec3 = (0.0, 0.0, 0.0)


class RevolveProfileOp(BaseModel):
    op: Literal["revolve_profile"]
    points_2d_mm: list[Point2D] = Field(min_length=3, max_length=64)
    angle_deg: float = Field(gt=0, le=360, default=360.0)
    offset_mm: Vec3 = (0.0, 0.0, 0.0)


class CutBoxOp(BaseModel):
    op: Literal["cut_box"]
    width_mm: float = Field(gt=0, le=2000)
    depth_mm: float = Field(gt=0, le=2000)
    height_mm: float = Field(gt=0, le=2000)
    offset_mm: Vec3 = (0.0, 0.0, 0.0)
    rotation_deg: Vec3 = (0.0, 0.0, 0.0)


class CutCylinderOp(BaseModel):
    op: Literal["cut_cylinder"]
    radius_mm: float = Field(gt=0, le=1000)
    height_mm: float = Field(gt=0, le=2000)
    axis: Axis = "Z"
    offset_mm: Vec3 = (0.0, 0.0, 0.0)
    rotation_deg: Vec3 = (0.0, 0.0, 0.0)


class UnionBoxOp(BaseModel):
    op: Literal["union_box"]
    width_mm: float = Field(gt=0, le=2000)
    depth_mm: float = Field(gt=0, le=2000)
    height_mm: float = Field(gt=0, le=2000)
    offset_mm: Vec3 = (0.0, 0.0, 0.0)
    rotation_deg: Vec3 = (0.0, 0.0, 0.0)


class UnionCylinderOp(BaseModel):
    op: Literal["union_cylinder"]
    radius_mm: float = Field(gt=0, le=1000)
    height_mm: float = Field(gt=0, le=2000)
    axis: Axis = "Z"
    offset_mm: Vec3 = (0.0, 0.0, 0.0)
    rotation_deg: Vec3 = (0.0, 0.0, 0.0)


class ShellOp(BaseModel):
    op: Literal["shell"]
    thickness_mm: float = Field(gt=0, le=50)
    open_face: FaceSelector = "+Z"


class FilletOp(BaseModel):
    op: Literal["fillet"]
    radius_mm: float = Field(gt=0, le=100)
    selector: EdgeSelector = "all"


class ChamferOp(BaseModel):
    op: Literal["chamfer"]
    distance_mm: float = Field(gt=0, le=100)
    selector: EdgeSelector = "top"


CadOperation = Annotated[
    Union[
        BoxOp,
        CylinderOp,
        ConeOp,
        SphereOp,
        ExtrudePolygonOp,
        ExtrudeSplineOp,
        LoftSectionsOp,
        RevolveProfileOp,
        CutBoxOp,
        CutCylinderOp,
        UnionBoxOp,
        UnionCylinderOp,
        ShellOp,
        FilletOp,
        ChamferOp,
    ],
    Field(discriminator="op"),
]


AnchorPoint = Literal[
    "center",
    "top_center",
    "bottom_center",
    "front_center",
    "rear_center",
    "left_center",
    "right_center",
    "top_front",
    "top_rear",
    "bottom_front_left",
    "bottom_front_right",
    "bottom_rear_left",
    "bottom_rear_right",
]


class ComponentMate(BaseModel):
    parent_key: str = Field(pattern=r"^[a-z][a-z0-9_]{1,48}$")
    parent_anchor: AnchorPoint = "top_center"
    child_anchor: AnchorPoint = "bottom_center"
    offset_mm: Vec3 = (0.0, 0.0, 0.0)


class ComponentTransform(BaseModel):
    position_mm: Vec3 = (0.0, 0.0, 0.0)
    rotation_deg: Vec3 = (0.0, 0.0, 0.0)


class CadComponent(BaseModel):
    component_key: str = Field(pattern=r"^[a-z][a-z0-9_]{1,48}$")
    name: str = Field(min_length=1, max_length=100)
    description: Optional[str] = Field(default=None, max_length=400)
    material_code: MaterialCode = "pla"
    color_hex: str = Field(pattern=r"^#[0-9A-Fa-f]{6}$", default="#D8D9D5")
    transform: ComponentTransform = Field(default_factory=ComponentTransform)
    mate: Optional[ComponentMate] = None
    parameters: list[NumericParameter] = Field(default_factory=list)
    operations: list[CadOperation] = Field(min_length=1, max_length=40)


class CadIrDocument(BaseModel):
    schema_version: Literal["1.0.0"] = CAD_IR_SCHEMA_VERSION
    product_name: str = Field(min_length=1, max_length=140)
    category: str = Field(min_length=1, max_length=80)
    summary: str = Field(min_length=1, max_length=600)
    units: Literal["mm"] = "mm"
    display_units: Literal["mm", "cm", "in"] = "mm"
    coordinate_system: Literal["right_handed_z_up"] = "right_handed_z_up"
    manufacturing_process: Literal["fdm", "sla", "cnc", "injection_moulding"] = "fdm"
    profile_code: str = "fdm_standard_220"
    parameters: list[NumericParameter] = Field(default_factory=list)
    components: list[CadComponent] = Field(min_length=1, max_length=24)
    engineering_notes: list[str] = Field(default_factory=list)
    potential_issues: list[str] = Field(default_factory=list)
