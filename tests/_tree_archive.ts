// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The tool tree the concurrent-install tests share: a `.tar.gz` holding
 * `bin/tool` and sixty library files under one top directory, `pkg-1.0`, as
 * release archives ship a tree. One generator, so the in-process and the
 * multi-process suites install the same layout.
 */

import { gzip, tar } from "../packages/core/mod.ts";

/** The archive's tree, stripped of `pkg-1.0`: what an install leaves behind. */
export async function treeArchive(): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const files = Array.from({ length: 60 }, (_, i) => ({
    name: `pkg-1.0/lib/f${i}`,
    data: encoder.encode(`file ${i}\n`),
  }));
  return await gzip(tar([
    { name: "pkg-1.0/bin/tool", data: encoder.encode("#!/bin/sh\n") },
    ...files,
  ]));
}
