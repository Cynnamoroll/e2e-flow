ARG NODE_IMAGE
FROM ${NODE_IMAGE}
ARG NODE_IMAGE
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
WORKDIR /opt/flow
COPY package.json package-lock.json ./
COPY vendor/e2e-flow-reporter-0.1.0-rc.3.tgz vendor/
RUN node -e 'if (!/@sha256:[a-f0-9]{64}$/.test(process.env.NODE_IMAGE) || process.version !== "v24.24.0" || process.arch !== "x64") process.exit(1)' \
    && echo '95b3ec392b5bccba2cd9cc0724f7c2ad554735130761c6fe95a7d8d7843ffdf3  vendor/e2e-flow-reporter-0.1.0-rc.3.tgz' | sha256sum -c - \
    && npm ci --ignore-scripts --no-audit --no-fund \
    && node node_modules/playwright-core/cli.js install --with-deps --only-shell chromium \
    && test -x /opt/browsers/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell \
    && chown node:node /opt/flow
COPY check.mjs e2e.config.ts receipt.e2e.ts index.html ./
USER node
