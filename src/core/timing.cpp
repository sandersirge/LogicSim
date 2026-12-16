#include "core/timing.hpp"

#include <format>
#include <set>

namespace logic {

std::string timingLabel(Value value) {
	if (value.width == 1) {
		return value.isX() || !value.fullyKnown() ? "X" : value.bits ? "1" : "0";
	}
	return value.fullyKnown() ? std::format("{:X}", value.bits) : "X";
}

std::string timingCsv(std::span<const TimingTrack> tracks, Tick end) {
	auto quoted = [](const std::string& s) -> std::string {
		if (s.find_first_of(",\"\n") == std::string::npos) {
			return s;
		}
		std::string q = "\"";
		for (char ch : s) {
			q += ch == '"' ? std::string("\"\"") : std::string(1, ch);
		}
		return q + "\"";
	};
	std::string text = "tick";
	std::set<Tick> ticks;
	for (const TimingTrack& t : tracks) {
		text += "," + quoted(t.name);
		if (t.history != nullptr) {
			for (const Change& c : t.history->changes) {
				if (c.tick < end) {
					ticks.insert(c.tick);
				}
			}
		}
	}
	text += "\n";
	for (Tick tick : ticks) {
		text += std::to_string(tick);
		for (const TimingTrack& t : tracks) {
			text +=
			    "," + timingLabel(t.history != nullptr ? t.history->at(tick, t.width) : Value::x(t.width));
		}
		text += "\n";
	}
	return text;
}

} // namespace logic
