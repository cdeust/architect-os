ARG BASE
FROM ${BASE}

# The pinned bookworm-slim base has Node. Only this build step needs a package mirror.
RUN test "$(dpkg --print-architecture)" = arm64 \
    && apt-get update \
    && apt-get install -y --no-install-recommends python3 findutils git \
    && rm -rf /var/lib/apt/lists/*

# BuildKit mounts only the explicit build context. The npm archive and installer stay out of the layers.
ARG ARCHIVE_SHA512
ARG CLIENT_SHA256
RUN --network=none --mount=type=bind,target=/src \
    python3 -IB /src/install-kit.py /src/client.tgz /opt/aos-builder "$ARCHIVE_SHA512" "$CLIENT_SHA256" arm64 \
    && install -m 0444 /src/app-server.py /opt/aos-builder/guest.py \
    && install -m 0444 /src/codex-guest.py /src/delta.py /src/portable.py /opt/aos-builder/ \
    && find /opt/aos-builder -type d -exec chmod 0555 {} + \
    && install -d -o 10001 -g 10001 -m 0700 /workspace \
    && mkdir /workspace/.git /workspace/.claude /workspace/.codex /workspace/steps /workspace/reflection

USER 10001:10001
WORKDIR /workspace
ENTRYPOINT []
CMD []
