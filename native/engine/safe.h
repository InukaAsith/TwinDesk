// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the system seals for this user (passwords, tokens, the certificate's passphrase on Windows), as Electron's
// safeStorage writes and reads it (Chromium's os_crypt): what earlier versions saved opens here, and what's saved here
// opens there. shared/seal.js on top. Asking the system may take a while or ask the person: at a start, or off the main thread.
//   Linux    a password in the keyring, AES-128-CBC: "v11". "v10": sealed without a keyring
//   Mac      a password in the Keychain, AES-128-CBC: "v10"
//   Windows  a key in Local State that DPAPI keeps, AES-256-GCM: "v10". Older ones: DPAPI alone
#pragma once
#include <filesystem>
#include <functional>
#include <optional>
#include <string>
#include <vector>

namespace td {

class Safe {
public:
  enum class Kind { Linux, Mac, Windows };
  using Bytes = std::optional<std::string>;
  struct System {
    Kind kind;
    std::function<std::vector<std::string>(bool make)> passwords; // Linux, Mac: ours first, then names Electron may have used
    std::function<Bytes(const std::string &)> protect, unprotect; // Windows: DPAPI
    std::filesystem::path state; // Windows: Local State, in the settings folder
  };
  explicit Safe(System s) : s_(std::move(s)) {}
#if defined(__APPLE__) || defined(_WIN32)
  static System here(const std::string &app, const std::filesystem::path &settings); // app: the name Electron had. Linux: the keyring's way comes from outside
#endif

  bool available() { return !keys(true).empty(); }
  Bytes seal(const std::string &text); // none: it can't be here
  Bytes open(const std::string &sealed); // none: another user's or computer's, or broken

  std::string keep(const std::string &text); // seal.js: "enc:<base64>", "plain:<text>", ""
  std::string unkeep(const std::string &kept);

private:
  const std::vector<std::string> &keys(bool make);
  const System s_;
  std::vector<std::string> keys_;
  bool asked_ = false;
};

} // namespace td
