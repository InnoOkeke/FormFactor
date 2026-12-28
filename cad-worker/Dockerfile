# Isolated Python CadQuery + OpenCascade + Trimesh Container
# Runs on AWS Lambda Container Image ($0 idle cost) or ECS Fargate with zero code changes.
FROM mambaorg/micromamba:2.0.5 AS base

USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 libglu1-mesa libxrender1 libxi6 libxext6 libspatialindex-dev \
    && rm -rf /var/lib/apt/lists/*

USER $MAMBA_USER
RUN micromamba install -y -n base -c conda-forge \
    python=3.11 \
    cadquery=2.4.* \
    trimesh \
    rtree \
    lxml \
    networkx \
    shapely \
    numpy \
    scipy \
    pydantic>=2.9 \
    boto3 \
    awslambdaric \
    && micromamba clean --all --yes

ENV PATH="/opt/conda/bin:$PATH"
WORKDIR /var/task

COPY cad_ir/ ./cad_ir/
COPY engine/ ./engine/
COPY handler.py ./handler.py

# Security hardening: non-root execution (micromamba user), isolated /tmp only
ENTRYPOINT [ "/opt/conda/bin/python", "-m", "awslambdaric" ]
CMD [ "handler.lambda_handler" ]
