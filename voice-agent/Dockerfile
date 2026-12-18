FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim AS base

WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PYTHONUNBUFFERED=1

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY agent.py models.py backend_reporter.py docker_entrypoint.py ./

EXPOSE 8081

CMD ["uv", "run", "--no-sync", "python", "docker_entrypoint.py"]
