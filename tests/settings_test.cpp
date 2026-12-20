// The command list's search (as in web/engine-tests/commands.spec.ts) and the saved settings.
#include "check.hpp"
#include "core/commands.hpp"
#include "core/settings.hpp"

#include <string>
#include <utility>
#include <vector>

using namespace logic;
using test::check;

int main() {
	const std::vector<std::pair<std::string, std::string>> commands = {{"Save as", "File"},
	                                                                   {"Fit circuit", "View"},
	                                                                   {"NAND", "Place"},
	                                                                   {"AND", "Place"},
	                                                                   {"carry and sum", "Go to"}};
	auto titles = [&](const char* query) {
		std::vector<int> scores;
		for (const auto& [title, group] : commands) {
			scores.push_back(matchScore(title, group, query));
		}
		std::vector<std::string> found;
		for (std::size_t i : byScore(scores)) {
			found.push_back(commands[i].first);
		}
		return found;
	};
	using Titles = std::vector<std::string>;
	check(titles("and") == Titles{"AND", "carry and sum", "NAND"}, "the start of a title comes first");
	check(titles("place and") == Titles{"AND", "NAND"}, "the group counts as well");
	check(titles("as save") == Titles{"Save as"}, "the words may be in any order");
	check(titles("nothing").empty() && titles("").size() == commands.size(), "nothing, and everything");

	Settings settings{.minimap = false, .light = true};
	check(loadSettings(saveSettings(settings)) == settings, "settings are kept");
	check(loadSettings("") == Settings{} && loadSettings("{\"light\": 3}") == Settings{},
	      "a broken file gives the usual settings");
	return test::report("settings_test");
}
