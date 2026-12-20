#pragma once

// The search in the command list (Ctrl+K). The same rules as in the web version
// (web/src/app/panels/commands.ts).
#include <string_view>
#include <vector>

namespace logic {

// How well a command matches: every word of the query must be in its title or its group (the menu it
// is in, "Place"...), whatever the case; 0: it does not
int matchScore(std::string_view title, std::string_view group, std::string_view query);

// The order to show commands with these scores in: the best first (else as they are), without those
// that do not match
std::vector<std::size_t> byScore(const std::vector<int>& scores);

} // namespace logic
