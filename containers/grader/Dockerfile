# Build once on the learner's machine. This context contains only Kenmap's runner.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS javascript
WORKDIR /opt/kenmap
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64
COPY --from=javascript /usr/local/bin/node /usr/local/bin/node
COPY --from=javascript /opt/kenmap /opt/kenmap
COPY requirements.lock /opt/kenmap/requirements.lock
RUN pip install --no-cache-dir --no-deps -r /opt/kenmap/requirements.lock && pip check
COPY runner.py django_tests.py /opt/kenmap/
COPY vitest.config.mjs jest-transform.cjs /opt/kenmap/
USER 65534:65534
ENTRYPOINT ["/usr/local/bin/python3", "-I", "/opt/kenmap/runner.py"]
