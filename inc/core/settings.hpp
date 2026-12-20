#pragma once

// What the user chose for the window (View menu), saved as settings.json in the settings folder:
// {"format": "logicsim-settings", "version": 1, "minimap": true, "light": false}
#include <filesystem>
#include <string>
#include <string_view>

namespace logic {

struct Settings {
	bool minimap = true; // the overview in the corner, while part of the circuit is out of view
	bool light = false;  // the light theme
	bool operator==(const Settings&) const = default;
};

std::string saveSettings(const Settings& settings);
// A missing or broken file gives the usual settings
Settings loadSettings(std::string_view text);
Settings loadSettingsFile(const std::filesystem::path& path);
bool saveSettingsFile(const std::filesystem::path& path, const Settings& settings);

} // namespace logic
