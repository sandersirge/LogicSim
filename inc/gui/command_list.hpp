#pragma once

// The command list (Ctrl+K): type a few letters of a menu command, a part to place, a labelled part
// to go to or a lesson, and press Enter. Also what the menus are made of, as they are in the list.
#include <functional>
#include <string>
#include <vector>

namespace gui {

struct MenuItem {
	std::string label{};
	std::string shortcut{};
	std::function<void()> action{}; // none: a separator, or a submenu when there are items
	bool enabled = true;
	bool checked = false;
	std::string tooltip{};
	std::vector<MenuItem> items{};
};
struct Menu {
	std::string label;
	std::vector<MenuItem> items;
};

struct Command {
	std::string title;
	std::string group; // the menu it is in, "Place", "Go to"...
	std::string shortcut;
	std::function<void()> run;
};
// What the menus can do now
std::vector<Command> menuCommands(const std::vector<Menu>& menus);

class CommandList {
public:
	// Opens it with these commands (what they refer to must stay as it is while it is open)
	void open(std::vector<Command> commands, std::string query = {});
	// Every frame; runs the command that was picked
	void draw();

private:
	std::vector<Command> commands_;
	std::string query_;
	int at_ = 0; // the one that Enter runs
	bool opened_ = false;
};

// Help > Keyboard and mouse: every shortcut and gesture, and what the wire colours mean
void drawShortcuts(bool& open);

} // namespace gui
