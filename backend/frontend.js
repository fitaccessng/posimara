'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

function mountFrontend(app, frontendDirectory) {
  const indexPath = path.join(frontendDirectory, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Built frontend entry point was not found: ${indexPath}`);
  }

  app.use(express.static(frontendDirectory));
  app.get('/{*path}', (req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) return next();
    return res.sendFile(indexPath);
  });
}

module.exports = { mountFrontend };
