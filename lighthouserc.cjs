const { chromium } = require("@playwright/test");

module.exports = {
  ci: {
    collect: {
      chromePath: chromium.executablePath(),
      startServerCommand: "node scripts/lighthouse-server.mjs",
      startServerReadyPattern: "Audit servers ready",
      startServerReadyTimeout: 150000,
      url: ["http://127.0.0.1:5180/", "http://127.0.0.1:5180/?audit=lobby"],
      puppeteerScript: "./scripts/lighthouse-setup.cjs",
      numberOfRuns: 3,
      settings: {
        disableStorageReset: true,
        onlyCategories: [
          "performance",
          "accessibility",
          "best-practices",
          "seo",
        ],
      },
    },
    assert: {
      assertions: {
        "http-status-code": "error",
        "document-title": "error",
        "html-has-lang": "error",
        "button-name": "error",
        "aria-dialog-name": "error",
        "color-contrast": "error",
        "link-name": "error",
        "image-alt": "error",
        label: "error",
        "errors-in-console": "error",
        "categories:performance": [
          "warn",
          { minScore: 0.7, aggregationMethod: "median" },
        ],
        "categories:accessibility": ["warn", { minScore: 0.95 }],
        "resource-summary:script:size": ["error", { maxNumericValue: 400000 }],
      },
    },
    upload: { target: "filesystem", outputDir: "test-artifacts/lighthouse" },
  },
};
