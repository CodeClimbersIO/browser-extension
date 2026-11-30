{
  description = "Ebb Browser Extension development environment";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = { self, nixpkgs, flake-utils }:
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = import nixpkgs { inherit system; };
      in
      {
        devShells.default = pkgs.mkShell {
          buildInputs = with pkgs; [
            # Node.js and package manager
            nodejs_20
            nodePackages.npm

            # Development tools
            nodePackages.typescript
            nodePackages.typescript-language-server

            # Browser extension development
            web-ext

            # Useful utilities
            jq
          ];

          shellHook = ''
            echo "Ebb Browser Extension dev environment"
            echo "Node.js: $(node --version)"
            echo "npm: $(npm --version)"
            echo ""
            echo "Run 'npm install' to install dependencies"
            echo "Run 'npm run dev' to start development"
            echo "Run 'npm run build' to build the extension"
          '';
        };
      }
    );
}
