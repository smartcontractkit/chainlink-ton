{
  stdenv,
  pkgs,
  lib,
}: let
  tonapiwaitlint = pkgs.callPackage ./tools/tonapiwaitlint {inherit pkgs;};
in
  pkgs.mkShell {
    buildInputs = with pkgs;
      [
        # nix tooling
        alejandra

        # Go 1.27 + tools
        go_1_27
        gopls
        delve
        golangci-lint
        tonapiwaitlint.golangci-lint-ton
        gotools
        # go-mockery is built with go1.27 in this nixpkgs, matching the module.
        go-mockery

        # TS/Node set of tools for changesets
        nodejs_24
        (yarn.override {nodejs = nodejs_24;})
        (pnpm.override {nodejs-slim = nodejs_24;})
        typescript
        typescript-language-server
        # Required dependency for @ledgerhq/hw-transport-node-hid -> usb
        node-gyp

        # Extra tools
        git
        jq
        kubectl
        kubernetes-helm
        yq-go # for manipulating golangci-lint config
      ]
      ++ lib.optionals stdenv.hostPlatform.isDarwin [
        libiconv

        # Required to support go build inside a nix devshell (c compiler dependency on SecTrustCopyCertificateChain/macOS 12+)
        # https://github.com/NixOS/nixpkgs/issues/433688#issuecomment-3231551949
        pkgs.apple-sdk_15
      ];

    shellHook = ''
      unset GOROOT
      unset GOTOOLDIR
      export GOTOOLCHAIN=local

      # use upstream golangci-lint config from core Chainlink repository, overriding the local prefixes
      golint() {
        golangci-lint-ton run --config ${tonapiwaitlint.golangci-lint-config} --path-mode "abs" "$@"
      }
    '';
  }
