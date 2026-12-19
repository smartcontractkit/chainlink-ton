# Notice: `pkgs.lib.fakeHash` can be used as a placeholder,
#   but `lock-nix-tidy` will only replace actual hashes.
{pkgs}: let
  # The proxyVendor module cache is not byte-identical across platforms, so the
  # hash is kept per platform. Every package builds the same root module and
  # therefore shares this value. Bump both with `nix run .#lock-nix-tidy` and
  # update the other platform from CI's "got:" hash.
  platformHash =
    if pkgs.stdenv.hostPlatform.isDarwin
    then "sha256-PTrXz+uaKLzT+LVcE1ZqeWHJIsLRnlNl2Kd9UY3zMcE="
    else "sha256-e+/gZY6dlOL2wSTlyJLeHJRgZRf3ROK+J1cRO1Fn8WM=";
in {
  chainlink-ton-extras = platformHash;
}
