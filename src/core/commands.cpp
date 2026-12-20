#include "core/commands.hpp"

#include <algorithm>
#include <cctype>
#include <sstream>
#include <string>

namespace logic {

namespace {

std::string lower(std::string_view text) {
	std::string result(text);
	std::ranges::transform(result, result.begin(),
	                       [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
	return result;
}

} // namespace

int matchScore(std::string_view title, std::string_view group, std::string_view query) {
	const std::string name = lower(title), all = lower(group) + " " + name;
	std::istringstream words(lower(query));
	int score = 1;
	for (std::string word; words >> word;) {
		if (!all.contains(word)) {
			return 0;
		}
		if (name.starts_with(word)) {
			score += 4;
		} else if (name.contains(" " + word)) {
			score += 3;
		} else if (name.contains(word)) {
			score += 2;
		}
	}
	return score;
}

std::vector<std::size_t> byScore(const std::vector<int>& scores) {
	std::vector<std::size_t> order;
	for (std::size_t i = 0; i < scores.size(); i++) {
		if (scores[i] > 0) {
			order.push_back(i);
		}
	}
	std::ranges::stable_sort(order, std::ranges::greater{}, [&](std::size_t i) { return scores[i]; });
	return order;
}

} // namespace logic
