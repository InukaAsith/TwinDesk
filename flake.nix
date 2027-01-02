{
  description = "TwinDesk — All your computers and your phone, working as one desk";

  # TwinDesk 4 has no Nix package yet: this is TwinDesk 3's, from its last release, with everything docs/nixos.md says.
  inputs.twindesk3.url = "github:InukaAsith/TwinDesk/v3.6.5";

  outputs = { self, twindesk3 }: {
    inherit (twindesk3) packages apps devShells overlays nixosModules;
  };
}
