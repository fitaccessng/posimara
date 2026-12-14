'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

function mountFrontend(app, frontendDirectory) {
  const indexPath = path.join(frontendDirectory, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Built frontend entry point was not found: ${indexPath}`);
  }

  app.use(express.static(frontendDirectory, {
    setHeaders(response, filePath) {
      const relativePath = path.relative(frontendDirectory, filePath);
      if (relativePath.startsWith(`assets${path.sep}`)) {
        response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        response.setHeader('Cache-Control', 'no-cache');
      }
    },
  }));
  app.get('/{*path}', (req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) return next();
    res.set('Cache-Control', 'no-cache');
    return res.sendFile(indexPath);
  });
}

module.exports = { mountFrontend };
