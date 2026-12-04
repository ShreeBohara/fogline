# Build once on the learner's machine. This context contains only Fogline's runner.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS javascript
WORKDIR /opt/fogline
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64
COPY --from=javascript /usr/local/bin/node /usr/local/bin/node
COPY --from=javascript /opt/fogline /opt/fogline
COPY requirements.lock /opt/fogline/requirements.lock
RUN pip install --no-cache-dir --no-deps -r /opt/fogline/requirements.lock && pip check
COPY runner.py django_tests.py /opt/fogline/
COPY vitest.config.mjs jest-transform.cjs /opt/fogline/
USER 65534:65534
ENTRYPOINT ["/usr/local/bin/python3", "-I", "/opt/fogline/runner.py"]
