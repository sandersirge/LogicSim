// The side panels driven with a simulated mouse: edges dragged, double-clicked, tabs clicked. ImGui
// runs without a window; nothing is drawn on a screen.
#include "gui/side_panels.hpp"

#include "check.hpp"

#include <imgui.h>

#include <cmath>
#include <filesystem>

using gui::PanelSide;
using test::check;

namespace {

constexpr float WIDTH = 1500.f, HEIGHT = 900.f, TOP = 75.f, PANEL_HEIGHT = 795.f;
constexpr float TAB_Y = TOP + PANEL_HEIGHT / 2;

struct Window {
	gui::SidePanels& panels;
	bool lesson = false;

	void frame() {
		ImGuiIO& io = ImGui::GetIO();
		io.DisplaySize = {WIDTH, HEIGHT};
		io.DeltaTime = 1.f / 60.f;
		ImGui::NewFrame();
		panels.update(WIDTH, lesson);
		panels.drawEdge(PanelSide::Left, TOP, PANEL_HEIGHT);
		panels.drawEdge(PanelSide::Right, TOP, PANEL_HEIGHT);
		ImGui::Render();
	}
	void frames(int n) {
		for (int i = 0; i < n; i++) {
			frame();
		}
	}
	void move(float x, float y) {
		ImGui::GetIO().AddMousePosEvent(x, y);
		frames(2);
	}
	void button(bool down) {
		ImGui::GetIO().AddMouseButtonEvent(0, down);
		frames(2);
	}
	void click(float x, float y) {
		move(x, y);
		button(true);
		button(false);
		frames(60); // until it has slid, and longer than a double click takes
	}
	void drag(float from, float to) {
		move(from, 200.f);
		button(true);
		for (int i = 1; i <= 8; i++) {
			move(from + (to - from) * static_cast<float>(i) / 8.f, 200.f);
		}
		button(false);
		frames(60);
	}
};

bool near(float a, float b) {
	return std::abs(a - b) < 0.5f;
}

} // namespace

int main() {
	ImGui::CreateContext();
	ImGuiIO& io = ImGui::GetIO();
	io.IniFilename = nullptr;
	unsigned char* pixels = nullptr;
	int w = 0, h = 0;
	io.Fonts->GetTexDataAsRGBA32(&pixels, &w, &h);

	std::filesystem::path file = std::filesystem::temp_directory_path() / "logicsim_side_panels_test.json";
	std::filesystem::remove(file);
	gui::SidePanels panels;
	panels.useFile(file);
	Window window{panels};
	window.frames(3);
	check(near(panels.canvasLeft(), 276.f) && near(panels.canvasRight(), WIDTH - 290.f), "the usual widths");

	// Dragging
	window.drag(276.f, 340.f);
	check(near(panels.canvasLeft(), 340.f), "the toolbox is as wide as its edge was dragged");
	window.drag(WIDTH - 290.f, WIDTH - 400.f);
	check(near(panels.canvasRight(), WIDTH - 400.f), "and the properties");
	window.move(340.f, 200.f);
	window.button(true);
	window.move(400.f, 200.f);
	check(near(panels.canvasLeft(), 400.f), "the edge is under the mouse while it is dragged");
	window.move(340.f, 200.f);
	window.button(false);

	// Collapsed by dragging it far in; its tab brings it back as wide as before
	window.drag(340.f, 40.f);
	check(!panels.open(PanelSide::Left) && panels.canvasLeft() == 0.f, "dragged far in it collapses");
	window.click(9.f, TAB_Y);
	check(panels.open(PanelSide::Left) && near(panels.canvasLeft(), 340.f),
	      "the tab brings it back as it was");

	// The tab collapses, smoothly
	window.move(340.f + 9.f, TAB_Y);
	window.button(true);
	window.button(false);
	float halfway = panels.canvasLeft();
	check(!panels.open(PanelSide::Left) && halfway > 0.f && halfway < 340.f, "it slides");
	window.frames(60);
	check(panels.canvasLeft() == 0.f, "out of sight");
	panels.toggle(PanelSide::Left);
	window.frames(60);
	window.click(WIDTH - 400.f - 9.f, TAB_Y);
	check(!panels.open(PanelSide::Right) && panels.canvasRight() == WIDTH, "the same on the right");
	window.drag(WIDTH - 2.f, WIDTH - 350.f);
	check(panels.open(PanelSide::Right) && near(panels.canvasRight(), WIDTH - 350.f),
	      "a collapsed panel can be dragged open");

	// Double-click on the edge: the usual width
	window.move(340.f, 200.f);
	for (int i = 0; i < 2; i++) {
		window.button(true);
		window.button(false);
	}
	window.frames(60);
	check(near(panels.canvasLeft(), 276.f), "double-click: the usual width");

	// A click alone changes nothing
	window.click(276.f + 3.f, 200.f);
	check(near(panels.canvasLeft(), 276.f), "a click on the edge does not move it");

	// A lesson has its own width
	window.lesson = true;
	window.frames(60);
	check(near(panels.canvasRight(), WIDTH - 370.f), "a lesson's panel is wider");
	window.drag(WIDTH - 370.f, WIDTH - 450.f);
	window.lesson = false;
	window.frames(60);
	check(near(panels.canvasRight(), WIDTH - 350.f), "the properties keep theirs");

	// Saved
	gui::SidePanels again;
	again.useFile(file);
	check(again.layout() == panels.layout() && again.layout().lesson == 450.f, "the layout is kept");
	std::filesystem::remove(file);
	ImGui::DestroyContext();
	return test::report("side_panels_test");
}
