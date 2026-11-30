// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The uv release `zuke` installs for a Python build whose `sdk.command` runs
 * `uv`, and where each platform's copy comes from. The one place the pin
 * lives, as `node_pin.ts` and `deno_pin.ts` are for Node and Deno.
 *
 * Astral publishes the uv binary to PyPI as one wheel per platform, so the
 * pin is each wheel's exact URL on PyPI's file host and its SHA-256,
 * both from `https://pypi.org/pypi/uv/<version>/json`. Bump the version, the
 * URLs and the checksums together.
 *
 * On Linux the pin is a wheel whose `uv` is statically linked, so the one
 * binary runs on glibc and musl (Alpine) alike: the `musllinux` wheel for
 * x86_64, and for aarch64 the one wheel uv publishes, tagged both ways. The
 * `manylinux` x86_64 wheel's binary needs glibc's loader. Check with `file`
 * when bumping: it must say `static`.
 *
 * @module
 */

/** A platform uv publishes a wheel for, as `zuke` names hosts: `os-arch`. */
export type UvPlatform =
  | "linux-x86_64"
  | "linux-aarch64"
  | "macos-x86_64"
  | "macos-aarch64"
  | "windows-x86_64"
  | "windows-aarch64";

/** One platform's wheel: where it is, and what it must hash to. */
export interface UvWheel {
  /** The wheel's download URL on PyPI's file host. */
  readonly url: string;
  /** Lowercase hex SHA-256 of the wheel. */
  readonly sha256: string;
}

/** The pinned uv release and each platform's wheel. */
export interface UvPin {
  /** The release version, e.g. `"0.13.10"`. */
  readonly version: string;
  /** The wheel for each supported platform. */
  readonly wheels: Readonly<Record<UvPlatform, UvWheel>>;
}

/** Where a wheel's files start: the PyPI file host. */
const FILES = "https://files.pythonhosted.org/packages";

/* cspell:disable */

/** The uv release `zuke` installs (published 2026-11-24), with its verified wheels. */
export const UV_PIN: UvPin = {
  version: "0.13.10",
  wheels: {
    "linux-x86_64": {
      url:
        `${FILES}/84/23/e5cef4e193cc203afaa4e034a6537cc1d63c3a4fdceb17986da0704aabb7/uv-0.13.10-py3-none-musllinux_1_1_x86_64.whl`,
      sha256:
        "ee403b6bbcfda1bc7db269be5c40c1624df27b3b838d3f8a416648e00e2de5d4",
    },
    "linux-aarch64": {
      url:
        `${FILES}/97/4b/12a9e73be39829da3ece358385c3c019ecdea91a5fc704381d584ad9a387/uv-0.13.10-py3-none-manylinux_2_17_aarch64.manylinux2014_aarch64.musllinux_1_1_aarch64.whl`,
      sha256:
        "e89dd26ea831dde70639ba0a798fa04a4c7c0226fd2b241da86218bfa370e495",
    },
    "macos-x86_64": {
      url:
        `${FILES}/77/0d/178749e47a7ea76ad7c4a0c736b11615f2b4a1af94a9983c987b724e20c1/uv-0.13.10-py3-none-macosx_10_12_x86_64.whl`,
      sha256:
        "19a76fd50a6a2bba38ee088d8336566856569be08196865f98132a08806581fc",
    },
    "macos-aarch64": {
      url:
        `${FILES}/5b/d6/78204b698ed27b425b9660105af4b388a379b0435ea2e77e783feca3f180/uv-0.13.10-py3-none-macosx_11_0_arm64.whl`,
      sha256:
        "2a9ff188b442419c7aadebc445fcc1f287b25f99af50fa6d563b90cc0047b7cf",
    },
    "windows-x86_64": {
      url:
        `${FILES}/cf/e4/d0704c116ada58e8450890e2defaaf2f07e8d264cf94669210e0823fbcb2/uv-0.13.10-py3-none-win_amd64.whl`,
      sha256:
        "d87b9cf8165f2b3cc596e856b5bf794da9cfad6d1b110ca9d87eed42a15b3684",
    },
    "windows-aarch64": {
      url:
        `${FILES}/8c/d7/59a108985cfc5f1cb0afea1108ff5a0bc4994b405af0825fb3085f068de8/uv-0.13.10-py3-none-win_arm64.whl`,
      sha256:
        "8b0a15613aae9a3e1c134bb5ee706583af0addced7eb1add992f8b1b3e3a92a0",
    },
  },
};

/* cspell:enable */
