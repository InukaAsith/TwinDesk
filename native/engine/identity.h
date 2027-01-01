// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// {linux,mac,windows}/identity.js: this computer's own certificate, made once and kept in the settings folder's identity/.
// Paired devices know this computer by its fingerprint, so what earlier versions made is used as it is.
//   Linux, Mac  key.pem (only this user reads it), cert.pem
//   Windows     identity.pfx, and its passphrase in identity.pass, sealed (safe.h)
#pragma once
#include "safe.h"

namespace td {

struct Identity {
  std::string keyPem, certPem, fp; // fp: sha256 of the certificate, plain hex
  std::string note; // for the log: the old one was put aside. "": nothing to say
  // Throws std::runtime_error with why. The first time takes a moment (an RSA key).
  static Identity load(const std::filesystem::path &settings); // PEM
  static Identity load(const std::filesystem::path &settings, Safe &safe); // Windows' way
  static std::string passphrase(const std::filesystem::path &settings, Safe &safe); // Windows': what opens identity.pfx
};

} // namespace td
