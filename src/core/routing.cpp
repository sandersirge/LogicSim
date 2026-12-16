#include "core/routing.hpp"

#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <queue>

namespace logic {

namespace {

constexpr int DX[] = {0, 1, 0, -1, 0}; // indexed by Facing (Any unused)
constexpr int DY[] = {0, 0, 1, 0, -1};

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

// The obstacles inside a search box as flags per cell, fast to look up in the search
class Grid {
public:
	Grid(const RouteRequest& r, int x0, int y0, int x1, int y1)
	    : from_(r.from), to_(r.to), x0_(x0), y0_(y0), width_(x1 - x0 + 2), height_(y1 - y0 + 2),
	      flags_(static_cast<std::size_t>(width_) * static_cast<std::size_t>(height_), 0) {
		auto box = [&](const Box& b, std::uint8_t flag) {
			for (int x = std::max(b.x0, x0); x <= std::min(b.x1, x1 + 1); x++) {
				for (int y = std::max(b.y0, y0); y <= std::min(b.y1, y1 + 1); y++) {
					set(x, y, flag);
				}
			}
		};
		for (const Box& b : r.parts) {
			box(b, BLOCKED);
		}
		for (const Box& b : r.notes) {
			box(b, NOTE);
		}
		for (Point p : r.avoid) {
			set(p.x, p.y, BLOCKED);
		}
		for (const std::vector<Point>& path : r.others) {
			for (size_t i = 0; i < path.size(); i++) {
				set(path[i].x, path[i].y, CORNER | WIRE);
				if (i == 0) {
					continue;
				}
				Point a = path[i - 1], b = path[i];
				int dx = (b.x > a.x) - (b.x < a.x), dy = (b.y > a.y) - (b.y < a.y);
				for (Point p = a; p != b;) {
					Point q{p.x + dx, p.y + dy};
					if (dy == 0) {
						set(std::min(p.x, q.x), p.y, H_EDGE);
					} else {
						set(p.x, std::min(p.y, q.y), V_EDGE);
					}
					set(q.x, q.y, WIRE);
					p = q;
				}
			}
		}
	}

	bool edgeTaken(int x, int y, int dx, int dy) const {
		return dy == 0 ? (at(std::min(x, x + dx), y) & H_EDGE) != 0
		               : (at(x, std::min(y, y + dy)) & V_EDGE) != 0;
	}
	bool passable(int x, int y) const { return isEnd(x, y) || (at(x, y) & (BLOCKED | CORNER)) == 0; }
	bool turnable(int x, int y) const { return passable(x, y) && (at(x, y) & WIRE) == 0; }
	bool crossing(int x, int y) const { return !isEnd(x, y) && (at(x, y) & WIRE) != 0; }
	bool onNote(int x, int y) const { return !isEnd(x, y) && (at(x, y) & NOTE) != 0; }

private:
	static constexpr std::uint8_t BLOCKED = 1, WIRE = 2, CORNER = 4, H_EDGE = 8, V_EDGE = 16, NOTE = 32;

	bool isEnd(int x, int y) const { return (x == from_.x && y == from_.y) || (x == to_.x && y == to_.y); }
	bool inside(int x, int y) const { return x >= x0_ && y >= y0_ && x < x0_ + width_ && y < y0_ + height_; }
	std::size_t index(int x, int y) const {
		return static_cast<std::size_t>(y - y0_) * static_cast<std::size_t>(width_) +
		       static_cast<std::size_t>(x - x0_);
	}
	std::uint8_t at(int x, int y) const { return inside(x, y) ? flags_[index(x, y)] : 0; }
	void set(int x, int y, std::uint8_t flag) {
		if (inside(x, y)) {
			flags_[index(x, y)] |= flag;
		}
	}

	Point from_, to_;
	int x0_, y0_, width_, height_;
	std::vector<std::uint8_t> flags_;
};

// A box around everything in the request (and the given points)
Box extent(const RouteRequest& r, const std::vector<Point>& extra) {
	Box all{r.from.x, r.from.y, r.from.x, r.from.y};
	auto include = [&](Point p) {
		all = {std::min(all.x0, p.x), std::min(all.y0, p.y), std::max(all.x1, p.x), std::max(all.y1, p.y)};
	};
	include(r.to);
	for (const Box& b : r.parts) {
		include({b.x0, b.y0});
		include({b.x1, b.y1});
	}
	for (const Box& b : r.notes) {
		include({b.x0, b.y0});
		include({b.x1, b.y1});
	}
	for (const std::vector<Point>& path : r.others) {
		std::ranges::for_each(path, include);
	}
	std::ranges::for_each(r.avoid, include);
	std::ranges::for_each(extra, include);
	return all;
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

std::optional<int> check(const std::vector<Point>& corners, const RouteRequest& request, const Grid& o,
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
void centre(std::vector<Point>& corners, int cost, const RouteRequest& request, const Grid& o,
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
	Box all = extent(request, corners);
	return check(corners, request, Grid(request, all.x0 - 1, all.y0 - 1, all.x1 + 1, all.y1 + 1), costs);
}

std::optional<Route> route(const RouteRequest& request, const RouteCosts& costs) {
	Point from = request.from, to = request.to;
	if (from == to) {
		return std::nullopt;
	}
	// Everything that is in the way lies inside this box: beyond it there is only free space
	Box all = extent(request, {});
	// One grid for every search box (the largest reaches 32 past the pins) and everything in the way
	constexpr int MAX_MARGIN = 32;
	Grid o(request, std::min(all.x0, std::min(from.x, to.x) - MAX_MARGIN) - 1,
	       std::min(all.y0, std::min(from.y, to.y) - MAX_MARGIN) - 1,
	       std::max(all.x1, std::max(from.x, to.x) + MAX_MARGIN) + 1,
	       std::max(all.y1, std::max(from.y, to.y) + MAX_MARGIN) + 1);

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
	int endDir = request.toFacing == Facing::Any ? 0 : static_cast<int>(opposite(request.toFacing));

	for (int margin : {4, 12, MAX_MARGIN}) {
		int x0 = std::min(from.x, to.x) - margin, x1 = std::max(from.x, to.x) + margin;
		int y0 = std::min(from.y, to.y) - margin, y1 = std::max(from.y, to.y) + margin;
		const Grid& grid = o;
		int width = x1 - x0 + 1;
		std::size_t states = static_cast<std::size_t>(width) * static_cast<std::size_t>(y1 - y0 + 1) * 5;
		std::vector<int> best(states, std::numeric_limits<int>::max());
		std::vector<int> parent(states, -1);
		auto state = [&](int x, int y, int dir) { return ((y - y0) * width + (x - x0)) * 5 + dir; };
		std::priority_queue<Node, std::vector<Node>, decltype(later)> open(later);
		int seq = 0;
		auto h = [&](int x, int y) { return (std::abs(x - to.x) + std::abs(y - to.y)) * costs.step; };
		auto push = [&](int x, int y, int dir, int g, int came) {
			auto k = static_cast<std::size_t>(state(x, y, dir));
			if (best[k] <= g) {
				return;
			}
			best[k] = g;
			parent[k] = came;
			open.push({g + h(x, y), g, seq++, x, y, dir});
		};
		push(from.x, from.y, 0, 0, -1);
		std::optional<Node> found;
		int foundCost = 0;
		bool reachedEdge = false; // else a bigger box would not find more
		while (!open.empty()) {
			Node n = open.top();
			open.pop();
			int k = state(n.x, n.y, n.dir);
			int g = best[static_cast<std::size_t>(k)];
			if (n.f != g + h(n.x, n.y)) {
				continue; // a better way here was found since
			}
			if (n.x == to.x && n.y == to.y) {
				found = n;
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
				if (turn && !grid.turnable(n.x, n.y)) {
					continue;
				}
				int nx = n.x + DX[dir], ny = n.y + DY[dir];
				if (nx < x0 || nx > x1 || ny < y0 || ny > y1) {
					reachedEdge = true;
					continue;
				}
				if (grid.edgeTaken(n.x, n.y, DX[dir], DY[dir]) || !grid.passable(nx, ny)) {
					continue;
				}
				bool atEnd = nx == to.x && ny == to.y;
				if (atEnd && endDir != 0 && dir != endDir) {
					continue;
				}
				int step = costs.step + (turn ? costs.bend : 0) +
				           (!atEnd && grid.crossing(nx, ny) ? costs.crossing : 0) +
				           (grid.onNote(nx, ny) ? costs.note : 0);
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
		for (int k = state(found->x, found->y, found->dir); k >= 0; k = parent[static_cast<std::size_t>(k)]) {
			int cell = k / 5;
			points.push_back({x0 + cell % width, y0 + cell / width});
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
