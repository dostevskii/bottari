#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 John HB <producer@frwks.studio>
import { run } from '../src/cli/index.js';

process.exitCode = await run(process.argv.slice(2));
