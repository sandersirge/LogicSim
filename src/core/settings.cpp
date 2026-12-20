#include "core/settings.hpp"

#include <nlohmann/json.hpp>

#include <fstream>
#include <sstream>

namespace logic {

std::string saveSettings(const Settings& settings) {
	nlohmann::json j = {{"format", "logicsim-settings"},
	                    {"version", 1},
	                    {"minimap", settings.minimap},
	                    {"light", settings.light}};
	return j.dump(2) + "\n";
}

Settings loadSettings(std::string_view text) {
	Settings settings;
	const nlohmann::json j = nlohmann::json::parse(text, nullptr, false);
	auto read = [&](const char* name, bool& value) {
		if (j.is_object() && j.contains(name) && j[name].is_boolean()) {
			value = j[name].get<bool>();
		}
	};
	read("minimap", settings.minimap);
	read("light", settings.light);
	return settings;
}

Settings loadSettingsFile(const std::filesystem::path& path) {
	std::ifstream in(path, std::ios::binary);
	std::ostringstream text;
	text << in.rdbuf();
	return loadSettings(text.str());
}

bool saveSettingsFile(const std::filesystem::path& path, const Settings& settings) {
	std::error_code error;
	std::filesystem::create_directories(path.parent_path(), error);
	std::ofstream out(path, std::ios::binary);
	out << saveSettings(settings);
	return static_cast<bool>(out.flush());
}

} // namespace logic
