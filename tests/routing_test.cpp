// Wire auto-routing: the cases in routing_cases.json (shared with the web version's tests), every
// route checked against the rules, and a bounded search on a large circuit within a time limit.
#include "check.hpp"
#include "core/routing.hpp"

#include <nlohmann/json.hpp>

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <format>
#include <fstream>
#include <sstream>

using test::check;
using namespace logic;

namespace {

// The time limit guards the router's speed; sanitizer builds run many times slower, so they get more
#if defined(__SANITIZE_ADDRESS__)
constexpr double LIMIT_MS = 20000;
#elif defined(__has_feature)
#if __has_feature(address_sanitizer)
constexpr double LIMIT_MS = 20000;
#else
constexpr double LIMIT_MS = 2000;
#endif
#else
constexpr double LIMIT_MS = 2000;
#endif

const std::filesystem::path ROOT = LOGICSIM_SOURCE_DIR;

Facing facing(const std::string& name) {
	if (name == "east") {
		return Facing::East;
	}
	if (name == "south") {
		return Facing::South;
	}
	if (name == "west") {
		return Facing::West;
	}
	if (name == "north") {
		return Facing::North;
	}
	return Facing::Any;
}

Point point(const nlohmann::json& j) {
	return {j.at(0).get<int>(), j.at(1).get<int>()};
}

std::string text(const std::vector<Point>& corners) {
	std::string s;
	for (Point p : corners) {
		s += std::format("({},{}) ", p.x, p.y);
	}
	return s;
}

void sharedCases() {
	std::ifstream file(ROOT / "tests" / "routing_cases.json", std::ios::binary);
	std::stringstream content;
	content << file.rdbuf();
	nlohmann::json data = nlohmann::json::parse(content.str());
	nlohmann::json results = nlohmann::json::array();
	for (const nlohmann::json& c : data["cases"]) {
		std::string name = c["name"];
		RouteRequest r;
		r.from = point(c["from"]);
		r.to = point(c["to"]);
		r.fromFacing = facing(c["fromFacing"]);
		r.toFacing = facing(c["toFacing"]);
		for (const nlohmann::json& b : c["parts"]) {
			r.parts.push_back({b[0], b[1], b[2], b[3]});
		}
		for (const nlohmann::json& o : c["others"]) {
			std::vector<Point> path;
			for (const nlohmann::json& p : o) {
				path.push_back(point(p));
			}
			r.others.push_back(path);
		}
		for (const nlohmann::json& p : c["avoid"]) {
			r.avoid.push_back(point(p));
		}
		for (const nlohmann::json& b : c["notes"]) {
			r.notes.push_back({b[0], b[1], b[2], b[3]});
		}
		std::optional<Route> found = route(r);
		if (c["cost"].is_null()) {
			check(!found, name + ": no route");
			continue;
		}
		if (!check(found.has_value(), name + ": a route is found")) {
			continue;
		}
		check(found->cost == c["cost"].get<int>(),
		      std::format("{}: costs {} (not {}): {}", name, c["cost"].get<int>(), found->cost,
		                  text(found->corners)));
		if (std::getenv("LOGICSIM_PRINT_ROUTES") != nullptr) {
			std::printf("%s: %s\n", name.c_str(), text(found->corners).c_str());
		}
		std::optional<int> checked = checkRoute(found->corners, r);
		check(checked && *checked == found->cost, name + ": keeps the rules: " + text(found->corners));
		if (c.contains("bends")) {
			check(found->bends() == c["bends"].get<int>(),
			      std::format("{}: {} bends: {}", name, c["bends"].get<int>(), text(found->corners)));
		}
		if (c.contains("corners")) {
			std::vector<Point> want;
			for (const nlohmann::json& p : c["corners"]) {
				want.push_back(point(p));
			}
			check(found->corners == want, std::format("{}: corners {}", name, text(found->corners)));
		}
	}
}

// The rules on their own
void rules() {
	RouteRequest r;
	r.from = {0, 0};
	r.to = {10, 0};
	r.fromFacing = Facing::East;
	r.toFacing = Facing::West;
	r.others = {{{2, 0}, {8, 0}}};
	check(!checkRoute({{0, 0}, {10, 0}}, r), "running along another signal's wire breaks the rules");
	r.others = {};
	r.parts = {{4, -2, 6, 2}};
	check(!checkRoute({{0, 0}, {10, 0}}, r), "so does going through a part");
	r.parts = {};
	check(!checkRoute({{0, 0}, {0, 1}, {10, 1}, {10, 0}}, r), "and leaving a pin the wrong way");
	check(checkRoute({{0, 0}, {10, 0}}, r) == 100, "a straight wire costs its length");
	check(facingOf({0, 1}, {0, 0, 4, 2}) == Facing::West && facingOf({4, 1}, {0, 0, 4, 2}) == Facing::East &&
	          facingOf({2, 2}, {0, 0, 4, 2}) == Facing::South &&
	          facingOf({2, 0}, {0, 0, 4, 2}) == Facing::North,
	      "a pin faces away from its part");
}

// A large board of parts with wires between them: the search stays bounded and quick
void large() {
	RouteRequest r;
	for (int gx = 0; gx < 40; gx++) {
		for (int gy = 0; gy < 40; gy++) {
			r.parts.push_back({gx * 10 + 2, gy * 10 + 2, gx * 10 + 6, gy * 10 + 6});
		}
	}
	for (int k = 0; k < 40; k++) {
		r.others.push_back({{k * 10 + 8, 0}, {k * 10 + 8, 400}}); // a vertical wire in every channel
	}
	r.from = {6, 4}; // the right side of the first part
	r.fromFacing = Facing::East;
	r.to = {392, 394}; // the left side of the last one
	r.toFacing = Facing::West;
	auto start = std::chrono::steady_clock::now();
	std::optional<Route> found = route(r);
	double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
	check(found.has_value() && checkRoute(found->corners, r).has_value(), "a route across a large board");
	check(ms < LIMIT_MS, std::format("found in {:.0f} ms", ms));
	// Far apart with no way through: the search gives up instead of searching everything
	r.avoid = {{391, 394}, {392, 393}, {392, 395}}; // around the end: it cannot be reached
	start = std::chrono::steady_clock::now();
	found = route(r);
	ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
	check(!found && ms < LIMIT_MS, std::format("no route, given up in {:.0f} ms", ms));
}

} // namespace

int main() {
	sharedCases();
	rules();
	large();
	return test::report("routing_test");
}
