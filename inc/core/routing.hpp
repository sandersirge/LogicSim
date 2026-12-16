#pragma once

// Wire auto-routing: a route on the grid between two pins with only horizontal and vertical steps,
// around the bodies of parts and off the wires of other signals. A* over (point, direction) with
// costs for length, bends and crossings; bounded to a box around the two pins that grows when
// nothing is found inside it. Pure: the editor gathers what is in the way.
#include "core/circuit.hpp"

#include <optional>
#include <vector>

namespace logic {

// Which way a pin faces: a wire leaves it (and arrives at it) along that direction
enum class Facing { Any, East, South, West, North };

struct Box {
	int x0 = 0, y0 = 0, x1 = 0, y1 = 0; // corners, inclusive: the outline belongs to the box
};

struct RouteRequest {
	Point from, to;
	Facing fromFacing = Facing::Any, toFacing = Facing::Any;
	std::vector<Box> parts;                 // bodies the route may not touch (outline included)
	std::vector<Box> notes;                 // text notes: it may cross them, at a cost
	std::vector<std::vector<Point>> others; // the corner points of the wires of other signals
	std::vector<Point> avoid;               // pins of other signals
};

struct RouteCosts {
	int step = 10;
	int bend = 40;
	int crossing = 60;
	int note = 30; // each step onto a text note
};

struct Route {
	std::vector<Point> corners; // from, the bends, to
	int cost = 0;
	int bends() const { return static_cast<int>(corners.size()) - 2; }
};

// The pin's facing from where it lies on its part's box
Facing facingOf(Point pin, const Box& part);

// Whether a path keeps the rules: off the parts (apart from its two ends), never along another
// signal's wire, no corner on another wire or another wire's corner on it, not through `avoid`
// (notes only cost more).
// Its cost when it does.
std::optional<int> checkRoute(const std::vector<Point>& corners, const RouteRequest& request,
                              const RouteCosts& costs = {});

// The cheapest route, or nullopt when there is none within the largest search box. The default
// L/Z route (see wirePath) is kept when it follows the rules and costs no more, so simple wires
// look as they always did.
std::optional<Route> route(const RouteRequest& request, const RouteCosts& costs = {});

// The bends of a route for Wire::bends (its corners without the two ends)
std::vector<Point> bendsOf(const Route& route);

} // namespace logic
