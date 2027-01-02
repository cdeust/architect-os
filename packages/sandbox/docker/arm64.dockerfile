ARG BASE
FROM ${BASE}

# Freeze both signed Bookworm indexes, including transitive dependencies. The security
# snapshot is historical. Check its exact InRelease bytes before installing anything.
RUN test "$(dpkg --print-architecture)" = arm64 \
    && node -p 'require("node:tls").rootCertificates.join("\n")' > /tmp/roots.pem \
    && printf '%s\n' \
        'Dir::Etc::sourcelist "/tmp/bookworm.list";' \
        'Dir::Etc::sourceparts "-";' \
        'Acquire::https::CaInfo "/tmp/roots.pem";' > /tmp/bookworm.conf \
    && export APT_CONFIG=/tmp/bookworm.conf \
    && printf '%s\n' \
        'deb [signed-by=/usr/share/keyrings/debian-archive-keyring.gpg] https://snapshot.debian.org/archive/debian/20270101T204524Z/ bookworm main' \
        'deb [signed-by=/usr/share/keyrings/debian-archive-keyring.gpg check-valid-until=no] https://snapshot.debian.org/archive/debian-security/20270101T224440Z/ bookworm-security main' > /tmp/bookworm.list \
    && apt-get update --error-on=any \
    && (cd /var/lib/apt/lists && printf '%s\n' \
        '77737fa4b34f2693e982cc9ee35736816c35a7778fc2d326cc1bbf5b301fe1aa  snapshot.debian.org_archive_debian_20270101T204524Z_dists_bookworm_InRelease' \
        'a68a85434b2c02d4015c62f3517bda1401637b484059fc7621deb4ae85dfc3d4  snapshot.debian.org_archive_debian-security_20270101T224440Z_dists_bookworm-security_InRelease' \
        | sha256sum --check --strict -) \
    && apt-get install -y --no-install-recommends python3=3.11.2-1+b1 findutils=4.9.0-4 git=1:2.39.5-0+deb12u3 \
    && rm -rf /var/lib/apt/lists/* /tmp/bookworm.conf /tmp/bookworm.list /tmp/roots.pem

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
