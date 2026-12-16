#include "core/routing.hpp"

#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <queue>
#include <unordered_map>
#include <unordered_set>

namespace logic {

namespace {

constexpr int DX[] = {0, 1, 0, -1, 0}; // indexed by Facing (Any unused)
constexpr int DY[] = {0, 0, 1, 0, -1};

std::uint64_t key(int x, int y) {
	return (static_cast<std::uint64_t>(static_cast<std::uint32_t>(x)) << 32) | static_cast<std::uint32_t>(y);
}

Facing opposite(Facing f) {
	switch (f) {
	case Facing::East:
		return Facing::West;
	case Facing::West:
		return Facing::East;
	case Facing::South:
		return Facing::North;
	case Facing::North:
		return Facing::South;
	default:
		return Facing::Any;
	}
}

// What is in the way, by grid point and grid edge
struct Obstacles {
	std::unordered_set<std::uint64_t> blocked; // part bodies and other signals' pins
	std::unordered_set<std::uint64_t> wire;    // every point on another signal's wire
	std::unordered_set<std::uint64_t> corner;  // the corners and ends of other signals' wires
	std::unordered_set<std::uint64_t> hEdge;   // (x, y)-(x+1, y) on another signal's wire
	std::unordered_set<std::uint64_t> vEdge;   // (x, y)-(x, y+1)
	std::unordered_set<std::uint64_t> note;    // text notes
	Point from, to;

	explicit Obstacles(const RouteRequest& r) : from(r.from), to(r.to) {
		for (const Box& b : r.parts) {
			for (int x = b.x0; x <= b.x1; x++) {
				for (int y = b.y0; y <= b.y1; y++) {
					blocked.insert(key(x, y));
				}
			}
		}
		for (Point p : r.avoid) {
			blocked.insert(key(p.x, p.y));
		}
		for (const Box& b : r.notes) {
			for (int x = b.x0; x <= b.x1; x++) {
				for (int y = b.y0; y <= b.y1; y++) {
					note.insert(key(x, y));
				}
			}
		}
		for (const std::vector<Point>& path : r.others) {
			for (size_t i = 0; i < path.size(); i++) {
				corner.insert(key(path[i].x, path[i].y));
				if (i == 0) {
					wire.insert(key(path[i].x, path[i].y));
					continue;
				}
				Point a = path[i - 1], b = path[i];
				int dx = (b.x > a.x) - (b.x < a.x), dy = (b.y > a.y) - (b.y < a.y);
				for (Point p = a; p != b;) {
					Point q{p.x + dx, p.y + dy};
					if (dy == 0) {
						hEdge.insert(key(std::min(p.x, q.x), p.y));
					} else {
						vEdge.insert(key(p.x, std::min(p.y, q.y)));
					}
					wire.insert(key(q.x, q.y));
					p = q;
				}
			}
		}
	}

	bool isEnd(int x, int y) const { return (x == from.x && y == from.y) || (x == to.x && y == to.y); }
	bool blockedAt(int x, int y) const { return !isEnd(x, y) && blocked.contains(key(x, y)); }
	bool edgeTaken(int x, int y, int dx, int dy) const {
		return dy == 0 ? hEdge.contains(key(std::min(x, x + dx), y))
		               : vEdge.contains(key(x, std::min(y, y + dy)));
	}
	// Passing straight through a point (not turning there)
	bool passable(int x, int y) const {
		return !blockedAt(x, y) && (isEnd(x, y) || !corner.contains(key(x, y)));
	}
	bool turnable(int x, int y) const { return passable(x, y) && !wire.contains(key(x, y)); }
	bool crossing(int x, int y) const { return !isEnd(x, y) && wire.contains(key(x, y)); }
	bool onNote(int x, int y) const { return !isEnd(x, y) && note.contains(key(x, y)); }
};

// The route a wire without bends takes: straight, or a Z through the middle column (as gui::wirePath)
std::vector<Point> plainPath(Point from, Point to) {
	if (from.x == to.x || from.y == to.y) {
		return {from, to};
	}
	int middle = (from.x + to.x) / 2;
	return {from, {middle, from.y}, {middle, to.y}, to};
}

bool reverses(int dir, int last) {
	return last != 0 && std::abs(dir - last) == 2;
}

int facingIndex(int dx, int dy) {
	if (dx > 0) {
		return 1;
	}
	if (dy > 0) {
		return 2;
	}
	if (dx < 0) {
		return 3;
	}
	return 4;
}

} // namespace

Facing facingOf(Point pin, const Box& part) {
	if (pin.x <= part.x0) {
		return Facing::West;
	}
	if (pin.x >= part.x1) {
		return Facing::East;
	}
	if (pin.y <= part.y0) {
		return Facing::North;
	}
	if (pin.y >= part.y1) {
		return Facing::South;
	}
	return Facing::Any;
}

namespace {

std::optional<int> check(const std::vector<Point>& corners, const RouteRequest& request, const Obstacles& o,
                         const RouteCosts& costs) {
	if (corners.size() < 2 || corners.front() != request.from || corners.back() != request.to) {
		return std::nullopt;
	}
	int cost = 0;
	int lastDir = 0;
	for (size_t i = 1; i < corners.size(); i++) {
		Point a = corners[i - 1], b = corners[i];
		if (a == b) {
			continue;
		}
		if (a.x != b.x && a.y != b.y) {
			return std::nullopt;
		}
		int dx = (b.x > a.x) - (b.x < a.x), dy = (b.y > a.y) - (b.y < a.y);
		int dir = facingIndex(dx, dy);
		if (lastDir == 0 && request.fromFacing != Facing::Any &&
		    dir != static_cast<int>(request.fromFacing)) {
			return std::nullopt;
		}
		if (lastDir != 0 && dir != lastDir) {
			if (reverses(dir, lastDir) || !o.turnable(a.x, a.y)) {
				return std::nullopt; // turning back, or a corner on another wire
			}
			cost += costs.bend;
		}
		for (Point p = a; p != b;) {
			if (o.edgeTaken(p.x, p.y, dx, dy)) {
				return std::nullopt;
			}
			p = {p.x + dx, p.y + dy};
			if (!o.passable(p.x, p.y)) {
				return std::nullopt;
			}
			if (p != b && o.crossing(p.x, p.y)) {
				cost += costs.crossing;
			}
			if (o.onNote(p.x, p.y)) {
				cost += costs.note;
			}
			cost += costs.step;
		}
		lastDir = dir;
	}
	if (request.toFacing != Facing::Any && lastDir != static_cast<int>(opposite(request.toFacing))) {
		return std::nullopt;
	}
	return cost;
}

// Equal-cost routes differ in where they turn; the search finds one that turns as late as it can.
// Each middle segment of a step (its neighbours go the same way) slides to the middle of its range
// instead, as far as the rules let it at the same cost.
void centre(std::vector<Point>& corners, int cost, const RouteRequest& request, const Obstacles& o,
            const RouteCosts& costs) {
	for (size_t i = 1; i + 2 < corners.size(); i++) {
		Point before = corners[i - 1], a = corners[i], b = corners[i + 1], after = corners[i + 2];
		bool vertical = a.x == b.x;
		int lo = vertical ? before.x : before.y, hi = vertical ? after.x : after.y;
		int at = vertical ? a.x : a.y;
		// A step: the segment before and the one after go the same way, so sliding keeps the length
		if ((lo < at) != (at < hi) || lo == at || at == hi) {
			continue;
		}
		if (lo > hi) {
			std::swap(lo, hi);
		}
		int middle = lo + (hi - lo) / 2;
		std::vector<int> candidates;
		for (int c = lo + 1; c < hi; c++) {
			candidates.push_back(c);
		}
		std::ranges::stable_sort(candidates, {}, [&](int c) { return std::abs(c - middle); });
		for (int c : candidates) {
			if (std::abs(c - middle) >= std::abs(at - middle)) {
				break; // no nearer to the middle than where it is
			}
			std::vector<Point> moved = corners;
			(vertical ? moved[i].x : moved[i].y) = c;
			(vertical ? moved[i + 1].x : moved[i + 1].y) = c;
			if (check(moved, request, o, costs) == cost) {
				corners = std::move(moved);
				break;
			}
		}
	}
}

} // namespace

std::optional<int> checkRoute(const std::vector<Point>& corners, const RouteRequest& request,
                              const RouteCosts& costs) {
	return check(corners, request, Obstacles(request), costs);
}

std::optional<Route> route(const RouteRequest& request, const RouteCosts& costs) {
	Point from = request.from, to = request.to;
	if (from == to) {
		return std::nullopt;
	}
	Obstacles o(request);

	// The default route first: kept when it is fine and no dearer
	std::vector<Point> plain = plainPath(from, to);
	std::optional<int> plainCost = check(plain, request, o, costs);

	struct Node {
		int f, g, seq, x, y, dir;
	};
	// Cheapest first; of equally cheap ones the one furthest along (fewer ties explored), then the
	// oldest
	auto later = [](const Node& a, const Node& b) {
		return a.f != b.f ? a.f > b.f : a.g != b.g ? a.g < b.g : a.seq > b.seq;
	};
	auto stateKey = [](int x, int y, int dir) {
		return (static_cast<std::uint64_t>(static_cast<std::uint32_t>(x)) << 32) |
		       (static_cast<std::uint64_t>(static_cast<std::uint16_t>(y)) << 3) |
		       static_cast<std::uint64_t>(dir);
	};
	int endDir = request.toFacing == Facing::Any ? 0 : static_cast<int>(opposite(request.toFacing));
	// Everything that is in the way lies inside this box: beyond it there is only free space
	Box all{std::min(from.x, to.x), std::min(from.y, to.y), std::max(from.x, to.x), std::max(from.y, to.y)};
	auto include = [&](Point p) {
		all = {std::min(all.x0, p.x), std::min(all.y0, p.y), std::max(all.x1, p.x), std::max(all.y1, p.y)};
	};
	for (const Box& b : request.parts) {
		include({b.x0, b.y0});
		include({b.x1, b.y1});
	}
	for (const std::vector<Point>& path : request.others) {
		std::ranges::for_each(path, include);
	}
	std::ranges::for_each(request.avoid, include);

	for (int margin : {4, 12, 32}) {
		int x0 = std::min(from.x, to.x) - margin, x1 = std::max(from.x, to.x) + margin;
		int y0 = std::min(from.y, to.y) - margin, y1 = std::max(from.y, to.y) + margin;
		std::priority_queue<Node, std::vector<Node>, decltype(later)> open(later);
		std::unordered_map<std::uint64_t, int> best;
		std::unordered_map<std::uint64_t, std::uint64_t> parent;
		int seq = 0;
		auto h = [&](int x, int y) { return (std::abs(x - to.x) + std::abs(y - to.y)) * costs.step; };
		auto push = [&](int x, int y, int dir, int g, std::uint64_t from) {
			std::uint64_t k = stateKey(x, y, dir);
			auto it = best.find(k);
			if (it != best.end() && it->second <= g) {
				return;
			}
			best[k] = g;
			parent[k] = from;
			open.push({g + h(x, y), g, seq++, x, y, dir});
		};
		push(from.x, from.y, 0, 0, std::numeric_limits<std::uint64_t>::max());
		std::optional<std::uint64_t> found;
		int foundCost = 0;
		bool reachedEdge = false; // else a bigger box would not find more
		while (!open.empty()) {
			Node n = open.top();
			open.pop();
			std::uint64_t k = stateKey(n.x, n.y, n.dir);
			int g = best[k];
			if (n.f != g + h(n.x, n.y)) {
				continue; // a better way here was found since
			}
			if (n.x == to.x && n.y == to.y) {
				found = k;
				foundCost = g;
				break;
			}
			for (int dir = 1; dir <= 4; dir++) {
				if (n.dir == 0 && request.fromFacing != Facing::Any &&
				    dir != static_cast<int>(request.fromFacing)) {
					continue;
				}
				if (reverses(dir, n.dir)) {
					continue; // no turning back
				}
				bool turn = n.dir != 0 && dir != n.dir;
				if (turn && !o.turnable(n.x, n.y)) {
					continue;
				}
				int nx = n.x + DX[dir], ny = n.y + DY[dir];
				if (nx < x0 || nx > x1 || ny < y0 || ny > y1) {
					reachedEdge = true;
					continue;
				}
				if (o.edgeTaken(n.x, n.y, DX[dir], DY[dir]) || !o.passable(nx, ny)) {
					continue;
				}
				bool atEnd = nx == to.x && ny == to.y;
				if (atEnd && endDir != 0 && dir != endDir) {
					continue;
				}
				int step = costs.step + (turn ? costs.bend : 0) +
				           (!atEnd && o.crossing(nx, ny) ? costs.crossing : 0) +
				           (o.onNote(nx, ny) ? costs.note : 0);
				push(nx, ny, dir, g + step, k);
			}
		}
		if (!found) {
			// A bigger box helps only when the search got to the edge of this one and there is
			// something in the way beyond it (around everything there is room enough)
			if (!reachedEdge || (x0 < all.x0 && y0 < all.y0 && x1 > all.x1 && y1 > all.y1)) {
				break;
			}
			continue;
		}
		if (plainCost && *plainCost <= foundCost) {
			return Route{plain, *plainCost};
		}
		// Walk back, keeping the corners
		std::vector<Point> points;
		for (std::uint64_t k = *found; k != std::numeric_limits<std::uint64_t>::max(); k = parent[k]) {
			int x = static_cast<int>(static_cast<std::int32_t>(k >> 32));
			int y = static_cast<int>(static_cast<std::int16_t>((k >> 3) & 0xFFFF));
			points.push_back({x, y});
		}
		std::ranges::reverse(points);
		std::vector<Point> corners{points.front()};
		for (size_t i = 1; i + 1 < points.size(); i++) {
			Point a = corners.back(), b = points[i], c = points[i + 1];
			bool straight = (a.x == b.x && b.x == c.x) || (a.y == b.y && b.y == c.y);
			if (!straight) {
				corners.push_back(b);
			}
		}
		corners.push_back(points.back());
		centre(corners, foundCost, request, o, costs);
		return Route{corners, foundCost};
	}
	if (plainCost) {
		return Route{plain, *plainCost};
	}
	return std::nullopt;
}

std::vector<Point> bendsOf(const Route& route) {
	if (route.corners.size() <= 2) {
		return {};
	}
	return {route.corners.begin() + 1, route.corners.end() - 1};
}

} // namespace logic
