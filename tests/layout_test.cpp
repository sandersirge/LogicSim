// The side panels' widths: dragging, collapsing, limits and the saved form (as in the web version's
// engine-tests/layout.spec.ts).
#include "core/layout.hpp"

#include "check.hpp"

using namespace logic;
using test::check;

int main() {
	const Layout start;
	for (SidePanel p : {SidePanel::Toolbox, SidePanel::Properties, SidePanel::Lesson}) {
		check(start.width(p) == limitsOf(p).initial, "the usual widths are the initial ones");
	}
	check(dragged(start, SidePanel::Toolbox, 301.4f).toolbox == 301.f, "the width follows the edge");
	check(dragged(start, SidePanel::Toolbox, 5000.f).toolbox == 480.f, "up to the largest width");
	check(dragged(start, SidePanel::Toolbox, 160.f).toolbox == 180.f, "and down to the smallest");

	Layout wide = dragged(start, SidePanel::Properties, 400.f);
	Layout closed = dragged(wide, SidePanel::Properties, 60.f);
	check(!closed.rightOpen && closed.leftOpen && closed.properties == 400.f,
	      "dragged far in it collapses and keeps its width");
	check(dragged(closed, SidePanel::Properties, 250.f).rightOpen, "dragged back out it opens");
	Layout lesson = dragged(start, SidePanel::Lesson, 500.f);
	check(lesson.lesson == 500.f && lesson.properties == 290.f, "a lesson has a width of its own");

	check(shownWidth(dragged(start, SidePanel::Toolbox, 480.f), SidePanel::Toolbox, 1000.f) == 380.f,
	      "the canvas keeps room in a narrow window");
	check(shownWidth(start, SidePanel::Toolbox, 300.f) == 180.f, "but not below the smallest width");

	check(loadLayout(saveLayout(closed)) == closed, "saved and read back");
	for (const char* bad :
	     {"", "{", "null", "[]", "{\"format\":\"other\"}", "{\"format\":3}",
	      "{\"format\":\"logicsim-layout\",\"widths\":{\"toolbox\":\"x\"},\"open\":{\"left\":3}}"}) {
		check(loadLayout(bad) == start, std::string("the usual layout for ") + bad);
	}
	Layout clamped = loadLayout(R"({"format":"logicsim-layout","widths":{"toolbox":9999,"lesson":1}})");
	check(clamped.toolbox == 480.f && clamped.lesson == 300.f && clamped.properties == 290.f,
	      "widths out of range are clamped");
	check(loadLayoutFile("no/such/layout.json") == start, "no file: the usual layout");
	return test::report("layout_test");
}
