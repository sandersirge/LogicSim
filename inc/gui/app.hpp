#pragma once

// The window: menu bar, simulation toolbar, toolbox on the left, properties on the right, status
// bar at the bottom and the circuit canvas in the middle.
#include "core/settings.hpp"
#include "gui/command_list.hpp"
#include "gui/editor.hpp"
#include "gui/learn.hpp"
#include "gui/lesson_panel.hpp"
#include "gui/side_panels.hpp"
#include "gui/timing_panel.hpp"
#include "gui/tour.hpp"
#include "gui/truth_table_window.hpp"

#include <SFML/Graphics/RenderWindow.hpp>
#include <SFML/Graphics/Texture.hpp>
#include <SFML/System/Clock.hpp>

#include <filesystem>
#include <functional>
#include <map>
#include <optional>
#include <string>
#include <vector>

namespace gui {

class App {
public:
	explicit App(std::filesystem::path programDir);
	~App();
	App(const App&) = delete;
	App& operator=(const App&) = delete;

	struct Options {
		std::filesystem::path file;       // circuit to open
		std::filesystem::path screenshot; // save a picture and quit
		logic::Tick ticks = 0;            // simulation ticks before the screenshot
		bool about = false;               // show Help > About (for screenshots)
		bool learn = false;               // show the Learn window (for screenshots)
		std::string lesson;               // start this lesson (where the progress says)
		int tour = 0;                     // show this step of the tour (1 = the first; 0 = none)
		std::string select;               // select the parts with this label (for screenshots)
		bool truthTable = false;          // show Tools > Truth table (for screenshots)
		bool light = false;               // the light theme
		bool timing = false;              // show View > Timing diagram
		std::optional<ImVec2> mouse;      // the mouse is here in the window (for screenshots)
		bool collapse = false;            // both side panels collapsed (for screenshots)
		std::string show;                 // for screenshots: "menu" (of what is under the mouse) or
		                                  // "text" (the selected part's, being edited),
		                                  // "part" (the selected one, in the middle),
		                                  // "commands" or "shortcuts"
	};
	int run(const Options& options);

private:
	void loadFonts();
	void menuBar();
	std::vector<Menu> menus(); // as they are now; the command list offers the same
	void openCommands(std::string query = {});
	void corner(ImVec2 canvasMax);
	void newCircuit();
	void saveSettings();
	void openTruthTable();
	void toolbar(float y);
	void toolbox(float y, float height);
	bool toolboxSection(const std::string& title, ImU32 hue);
	void partTiles(const std::vector<const logic::KindInfo*>& kinds);
	void properties(float y, float height);
	void focusSearch();
	void statusBar();
	void fileDialog();
	void confirmDialog();
	void messageDialog();
	void chipDialog();
	void newChip(); // opens it, for the selection
	void aboutDialog();
	void breadcrumbs(ImVec2 at);
	bool appKey(const sf::Event::KeyPressed& key);
	void updateTitle();

	// What the file dialog is for
	enum class FileTask { Open, Save, ImportChips, ExportChips, SaveImage };

	// Runs the action now, or after asking when there are unsaved changes
	void guarded(std::function<void()> action);
	void openFile(const std::filesystem::path& path);
	void saveOrAsk();
	void saveTo(const std::filesystem::path& path);
	bool capture(const std::filesystem::path& path);
	void clearWindow();
	bool savePicture(const std::filesystem::path& path);
	void importChips(const std::filesystem::path& path);
	void showFileDialog(FileTask task);
	std::filesystem::path examplesDir() const;
	// A folder shipped with the program ("examples", "lessons"), wherever the install put it
	std::filesystem::path dataDir(const char* name) const;
	// Opens a lesson where it was left (asking first about unsaved changes, unless `ask` is false:
	// from one lesson to the next, the lesson's circuit is let go)
	void startLesson(const std::string& id, bool ask = true);
	void lessonAction(LessonPanel::Action action);
	void showMessage(std::string text);

	sf::RenderWindow window_;
	Editor editor_;
	std::filesystem::path programDir_;
	bool imguiReady_ = false;
	float menuHeight_ = 0.f;

	SidePanels panels_;
	CommandList commandList_;
	bool shortcutsOpen_ = false; // Help > Keyboard and mouse was picked
	logic::Settings settings_;
	std::filesystem::path settingsFile_; // empty: not saved
	float minimapShown_ = 0.f;
	std::vector<std::filesystem::path> exampleFiles_;
	float timingShown_ = 0.f;
	// The toolbox's search field
	std::string search_;
	bool searchFocus_ = false;
	ImFont* smallFont_ = nullptr; // names in the toolbox (nullptr: the usual font)

	// File dialog
	bool fileDialogOpen_ = false;
	FileTask fileTask_ = FileTask::Open;
	std::filesystem::path dialogDir_;
	std::string dialogName_;
	std::filesystem::path picturePath_; // where to save a picture at the next frame
	std::filesystem::path replacePath_; // the existing file the Save dialog asks about
	// New chip from the selection
	bool chipDialogOpen_ = false;
	std::string newChipName_;
	float newChipColor_[3] = {0.20f, 0.27f, 0.41f};
	std::string newChipDescription_;
	std::string newChipError_;
	// Unsaved-changes question
	bool confirmOpen_ = false;
	std::function<void()> pendingAction_;
	// Error / warning message
	std::string message_;
	bool messageOpen_ = false;
	std::string title_;
	// Help > About, with the logo
	bool aboutOpen_ = false;
	sf::Texture logo_;
	bool logoReady_ = false;
	// The learning mode: the course, progress and the Learn window; the lesson being done
	std::optional<Learn> learn_;
	TruthTableWindow truthTable_;
	TimingPanel timing_;
	size_t timingSignals_ = 0; // how many there were last frame (a new one opens the panel)
	Editor::Context context_;  // what the last right click was on
	void contextMenu();
	std::optional<LessonPanel> lesson_;
	// The tour of the window, and where its parts are (recorded while drawing them)
	Tour tour_;
	std::map<std::string, Box> anchors_;
	void startTour();
	TourState tourState() const;
	// Double clicks on the canvas
	sf::Clock lastClick_;
	bool mouseInWindow_ = false;
	sf::Vector2i lastClickAt_{-100, -100};
};

} // namespace gui
