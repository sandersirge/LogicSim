#pragma once

// The timing diagram's data as text: what each signal showed at every tick where one changed.
#include "core/simulator.hpp"

#include <span>
#include <string>

namespace logic {

struct TimingTrack {
	std::string name;
	int width = 1;
	const History* history = nullptr; // nullptr: nothing recorded (shows X)
};

// A value as the diagram labels it: "1", "0", "X" for one bit; hex for buses ("2A", "X")
std::string timingLabel(Value value);

// "tick,A,B" then a row for each tick at which a signal changed, up to (not including) end
std::string timingCsv(std::span<const TimingTrack> tracks, Tick end);

} // namespace logic
