// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "soundmesh.h"
#include "js.h"

namespace td {

namespace {
constexpr size_t kPerOut = 6; // mesh-graph.js SERVICES.sound: active edges one provider keeps
bool known(const std::string &os) { return os == "mac" || os == "win" || os == "linux" || os == "android" || os == "ios"; }
Json orNull(const Json &v) { return js::truthy(v) ? v : Json(); }
} // namespace

SoundMesh::SoundMesh(Hooks h) : on_(std::move(h)), selected_(on_.selected()) {
  for (const Device &d : on_.devices()) if (d.connected) added(d.id);
}

SoundMesh::Device SoundMesh::device(const std::string &id) const {
  for (Device &d : on_.devices()) if (d.id == id) return std::move(d);
  return Device{};
}

void SoundMesh::added(const std::string &id) {
  if (id.empty()) return;
  if (!of(id)) {
    Sound::Hooks h = on_.edge(id);
    h.connected = [this, id] { return device(id).connected; };
    h.current = [this, id] {
      const Device d = device(id);
      return d.connected ? Json{{"deviceId", d.id}, {"name", d.name}} : Json();
    };
    h.cfg = on_.cfg;
    h.id = [id] { return id; };
    h.consent = on_.consent;
    h.sends = [this, id] { return sends(id); }; // the graph's edge, not only the switch (its limit; the same switch inside)
    byId_.emplace_back(id, std::make_unique<Sound>(std::move(h)));
    Sound &s = *byId_.back().second;
    if (speakers_.kind() != Json::Null) s.setSpeakers(speakers_);
    s.welcome(); // its welcome went out before this Sound listened
  }
  apply();
}

void SoundMesh::removed() { apply(); }

void SoundMesh::changed() {
  const std::string now = on_.selected();
  if (now == selected_) return; // only then: apply() tells each device our policy
  selected_ = now;
  apply();
}

void SoundMesh::apply() {
  for (size_t k = 0; k < byId_.size(); k++) byId_[k].second->apply();
}

Sound *SoundMesh::of(const std::string &id) {
  for (const auto &x : byId_) if (x.first == id) return x.second.get();
  return nullptr;
}

// The sound graph from here (docs/mesh-graph.md): every device that can take it and whose switch is on; of more than the limit
// the selected one first, then by id.
bool SoundMesh::sends(const std::string &id) const {
  const Device self = on_.self();
  if (self.id.empty() || !known(self.os)) return false;
  std::vector<std::string> to;
  for (const Device &d : on_.devices())
    if (d.connected && d.id != self.id && known(d.os) && (on_.consent ? on_.consent(d.id, "out") : js::truthy(on_.cfg()["send"]))) to.push_back(d.id);
  const std::string selected = on_.selected();
  std::sort(to.begin(), to.end(), [&](const std::string &a, const std::string &b) {
    if ((a == selected) != (b == selected)) return a == selected;
    return js::before(a, b);
  });
  return std::find(to.begin(), to.begin() + ptrdiff_t(std::min(to.size(), kPerOut)), id) != to.begin() + ptrdiff_t(std::min(to.size(), kPerOut));
}

// The selected device's, as the Audio page shows one device; edges: every connected device's.
Json SoundMesh::view() {
  Sound *selected = of(on_.selected());
  Json base = selected ? selected->view() : Json{{"receiving", false}, {"sending", false}, {"error", ""}, {"macAccepts", false}}, edges = Json::List{};
  std::string error = base["error"].s();
  for (const auto &x : byId_) {
    const Device d = device(x.first);
    if (!d.connected) continue;
    const Json v = x.second->view();
    if (error.empty()) error = v["error"].s();
    edges.push(Json{{"id", d.id}, {"name", d.name}, {"sending", v["sending"]}, {"receiving", v["receiving"]}, {"accepts", v["macAccepts"]}, {"error", v["error"]}, {"os", d.os},
                    // both switches: the device's own pair
                    {"sendOn", on_.consent ? on_.consent(d.id, "out") : js::truthy(on_.cfg()["send"])}, {"recvOn", on_.consent ? on_.consent(d.id, "in") : js::truthy(on_.cfg()["receive"])},
                    {"remote", orNull(v["remote"])}, {"local", orNull(v["local"])}});
  }
  base.set("error", error), base.set("edges", edges);
  return base;
}

bool SoundMesh::setRoute(const std::string &id, const std::string &dir, const Json &outs) {
  Sound *s = of(id);
  return s && s->setRoute(dir, outs);
}

void SoundMesh::setSpeakers(const Json &list) {
  speakers_ = list;
  for (const auto &x : byId_) x.second->setSpeakers(list);
}

} // namespace td
