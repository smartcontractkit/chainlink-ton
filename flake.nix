{
  description = "Chainlink TON - a repository of Chainlink integration components to support TON";

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = inputs @ {
    self,
    nixpkgs,
    flake-utils,
    ...
  }:
    flake-utils.lib.eachSystem
    # nixpkgs >= 26.11 dropped x86_64-darwin support, so we drop it from the list
    ["aarch64-darwin" "aarch64-linux" "x86_64-linux"]
    (system: let
      # nixpkgs' go_1_27 is 1.27.4, but the modules require go >= 1.27.5.
      # Use the official 1.27.5 distribution until nixpkgs catches up.
      goPlatforms = {
        aarch64-darwin = "darwin-arm64";
        x86_64-linux = "linux-amd64";
        aarch64-linux = "linux-arm64";
      };
      goHashes = {
        darwin-arm64 = "sha256-/D5CrSUzFso4C4x5ZQ5ZSaIHADUkC8uhQCBADu8Z0rA=";
        linux-amd64 = "sha256-F0so6u2rBO+YvxTuctJBItFPZvzeYYx2Aoth2fiP/5E=";
        linux-arm64 = "sha256-Zkbw/KQfiAkK7z67/CuTqAszwynxb4oUAwKAnuoOu9s=";
      };
      goOverlay = _final: prev: {
        go_1_27 = let
          platform = goPlatforms.${system};
        in
          prev.stdenvNoCC.mkDerivation {
            pname = "go";
            version = "1.27.5";
            src = prev.fetchurl {
              url = "https://go.dev/dl/go1.27.5.${platform}.tar.gz";
              hash = goHashes.${platform};
            };
            dontStrip = true;
            # Attributes buildGoModule reads from the go package.
            CGO_ENABLED = 1;
            installPhase = ''
              runHook preInstall
              mkdir -p $out/share
              cp -r . $out/share/go
              mkdir -p $out/bin
              ln -s $out/share/go/bin/go $out/bin/go
              ln -s $out/share/go/bin/gofmt $out/bin/gofmt
              runHook postInstall
            '';
          };
      };
      pkgs = import nixpkgs {
        inherit system;
        overlays = [goOverlay];
        config.allowUnfreePredicate = pkg:
          builtins.elem (nixpkgs.lib.getName pkg) [
            "chainlink-contracts-ton" # BUSL-1.1 license
          ];
      };

      # The rev (git commit hash) of the current flake
      rev = self.rev or self.dirtyRev or "-";

      # The common arguments to pass to the packages
      commonArgs = {
        inherit pkgs;
        inherit rev;
      };

      # Resolve root module
      chainlink-ton = pkgs.callPackage ./cmd/chainlink-ton commonArgs;
      chainlink-ton-extras = pkgs.callPackage ./cmd/chainlink-ton-extras commonArgs;
      # Resolve tools
      dependency-analyzer = pkgs.callPackage ./tools/dependency_analyzer commonArgs;
      oplint = pkgs.callPackage ./scripts/oplint commonArgs;

      # Resolve sub-modules
      contracts = pkgs.callPackage ./contracts {
        inherit pkgs;
        inherit rev;
        inherit oplint;
      };
      integration-tests = pkgs.callPackage ./integration-tests {
        inherit pkgs;
        inherit rev;
        inherit chainlink-ton;
        # TODO: why the pkg rename here?
        jetton-contracts = contracts.packages.contracts-jetton-func;
      };

      # Nix devex
      lock-nix-tidy = pkgs.writeShellApplication {
        name = "lock-nix-tidy";
        runtimeInputs = [
          pkgs.nix
          pkgs.jq
          pkgs.coreutils
          pkgs.findutils
          pkgs.gnugrep
          pkgs.gawk
          pkgs.gnused
        ];
        text = builtins.readFile ./scripts/lock-nix-tidy.sh;
      };
    in rec {
      # Output a set of dev environments (shells)
      devShells =
        {
          default = pkgs.callPackage ./shell.nix {inherit pkgs;};
          # Development shell for dependency analyzer
          dependency-analyzer = pkgs.callPackage ./tools/dependency_analyzer/shell.nix {inherit pkgs;};
        }
        // contracts.devShells
        // integration-tests.devShells;

      # Output a set of packages (e.g., CL core node plugins, sc artifacts, etc.)
      packages =
        {
          # Chainlink core node plugin (default + alias)
          inherit chainlink-ton;
          inherit chainlink-ton-extras;
          default = chainlink-ton;
          # Dependency analyzer
          dependency-analyzer = dependency-analyzer.packages.default;
          # Validate struct opcodes
          inherit oplint;

          inherit lock-nix-tidy;
        }
        // contracts.packages;
    });
}
