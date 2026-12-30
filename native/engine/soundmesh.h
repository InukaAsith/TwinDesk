// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Sound with several devices: shared/sound-mesh.js. One Sound per connected device, each with its own policy both ways, its
// own session and its own state, so this computer's sound plays on every device whose switch is on, and every device's sound
// can play here, at once. Which of our edges send is the sound graph's (shared/mesh-graph.js: every allowed one, up to its
// limit); each edge's own Sound does the rest. engine/test/soundmesh.js holds it against the JavaScript.
#pragma once
#include "sound.h"

namespace td {

class SoundMesh {
public:
  struct Device {
    std::string id, name, os; // os: mac, win, linux, android, ios; "" not known
    bool connected = false;
  };
  struct Hooks {
    // What the device's Sound has besides what's set here: connected, current, cfg, id, consent and sends.
    std::function<Sound::Hooks(const std::string &id)> edge;
    std::function<Json &()> cfg; // settings.audio
    std::function<Device()> self;
    std::function<std::vector<Device>()> devices; // in the order they came
    std::function<std::string()> selected;
    std::function<bool(const std::string &id, const char *dir)> consent; // each device's own pair; may be missing
  };
  explicit SoundMesh(Hooks h);
  SoundMesh(const SoundMesh &) = delete;

  void added(const std::string &id); // a device is connected
  void removed(); // … or has gone: another edge may send now
  void changed(); // something of the devices changed: every edge again if it's the selection (settings.audio is its pair)
  void apply(); // after a settings change

  Sound *of(const std::string &id); // the device's, for its messages, its program and its link's welcome and closed
  Json view();
  bool setRoute(const std::string &id, const std::string &dir, const Json &outs);
  void setSpeakers(const Json &list); // this computer's: every device's mixer shows them

  bool sends(const std::string &id) const; // is our edge to it active?

private:
  Device device(const std::string &id) const;

  const Hooks on_;
  std::vector<std::pair<std::string, std::unique_ptr<Sound>>> byId_;
  std::string selected_;
  Json speakers_;
};

} // namespace td
