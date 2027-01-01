// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web's certificates, kept in <settings>/web: shared/web/{webca,x509}.js. An authority of this computer's own (made once; a
// phone trusts it once, from the profile the page offers; good for .local names and home addresses alone) and the server's certificate
// it signs, made again when an address it doesn't name shows up or a month before it runs out.
#pragma once
#include <filesystem>
#include <string>
#include <vector>

namespace td::webcert {

struct Pair {
  std::string keyPem, certPem;
};
struct Certs {
  Pair ca, leaf;
  bool fresh = false; // the leaf was made just now
};
Certs load(const std::filesystem::path &dir, const std::string &host, const std::vector<std::string> &aliases, std::vector<std::string> ips); // throws: why not
Pair makeCa(const std::string &cn, int days = 3650);
Pair makeLeaf(const Pair &ca, const std::string &cn, const std::vector<std::string> &dns, const std::vector<std::string> &ips, int days = 800);
std::string der(const std::string &pem);
std::string mobileconfig(const std::string &certPem, const std::string &name); // the profile an iPhone installs

std::string newKey(); // P-256, as PEM
void keep(const std::filesystem::path &file, const std::string &text, bool secret); // secret: this user alone reads it. Throws
std::string read(const std::filesystem::path &file); // "": it can't be

} // namespace td::webcert
