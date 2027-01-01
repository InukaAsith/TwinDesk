// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "link.h"
#include <map>

namespace td::mac {
// Discovery may move a link to a faster network after pairing. Remember the
// address we authenticated on until the link is forgotten or replaced.
class Endpoints {
public:
  void connected(const std::shared_ptr<Link> &link) {
    if (!link || !link->authed()) return;
    const auto s = link->socket();
    if (!s || s->ble) return;
    for (auto i = last_.begin(); i != last_.end();) {
      if (auto was = i->second.lock(); !was || was == link) i = last_.erase(i);
      else ++i;
    }
    last_[{s->address, s->port}] = link;
  }
  std::shared_ptr<Link> find(const std::vector<std::shared_ptr<Link>> &links, const std::string &address, int port) const {
    for (const auto &link : links) {
      const auto &p = link->pairing();
      if (p["address"].is(address) && p["port"].i() == port) return link;
    }
    const auto i = last_.find({address, port});
    if (i == last_.end()) return {};
    auto link = i->second.lock();
    return std::find(links.begin(), links.end(), link) == links.end() ? nullptr : link;
  }
private:
  std::map<std::pair<std::string, int>, std::weak_ptr<Link>> last_;
};
} // namespace td::mac
