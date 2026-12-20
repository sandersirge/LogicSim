#include "gui/app.hpp"

#include "core/json_io.hpp"
#include "core/version.hpp"
#include "gui/draw.hpp"
#include "gui/learn.hpp"
#include "gui/logo.hpp"
#include "gui/theme.hpp"

#include <SFML/Config.hpp>
#include <SFML/Graphics/Image.hpp>
#include <SFML/Graphics/Texture.hpp>
#include <SFML/Graphics/View.hpp>
#include <SFML/System/Clock.hpp>
#include <imgui-SFML.h>
#include <imgui.h>
#include <imgui_stdlib.h>

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <format>
#include <initializer_list>
#include <utility>

namespace gui {

namespace {

constexpr float TOOLBAR_HEIGHT = 48.f;
constexpr float STATUS_HEIGHT = 30.f;

constexpr ImGuiWindowFlags PANEL_FLAGS =
    ImGuiWindowFlags_NoMove | ImGuiWindowFlags_NoResize | ImGuiWindowFlags_NoCollapse |
    ImGuiWindowFlags_NoTitleBar | ImGuiWindowFlags_NoBringToFrontOnFocus | ImGuiWindowFlags_NoSavedSettings;

const char* firstExisting(std::initializer_list<const char*> paths) {
	for (const char* path : paths) {
		std::error_code error;
		if (std::filesystem::exists(path, error)) {
			return path;
		}
	}
	return nullptr;
}

void place(float x, float y, float w, float h) {
	ImGui::SetNextWindowPos({x, y});
	ImGui::SetNextWindowSize({w, h});
}

// "flip" is in "JK flip-flop", whatever the case
bool contains(std::string_view text, std::string_view part) {
	auto same = [](char a, char b) {
		return std::tolower(static_cast<unsigned char>(a)) == std::tolower(static_cast<unsigned char>(b));
	};
	return std::ranges::search(text, part, same).begin() != text.end() || part.empty();
}

// Where the last ImGui item / the current window is on the screen (for the tour)
Box itemBox() {
	return {ImGui::GetItemRectMin(), ImGui::GetItemRectMax()};
}

Box windowBox() {
	ImVec2 pos = ImGui::GetWindowPos(), size = ImGui::GetWindowSize();
	return {pos, {pos.x + size.x, pos.y + size.y}};
}

} // namespace

App::App(std::filesystem::path programDir)
    : window_(sf::VideoMode({1500u, 900u}), "LogicSim"), programDir_(std::move(programDir)) {
	window_.setVerticalSyncEnabled(true);
	window_.setMinimumSize(sf::Vector2u{1000u, 650u});
	// The logo as window icon (title bar, taskbar, window switcher); on Windows the .exe has it too
	std::vector<std::uint8_t> icon = drawLogo(64);
	window_.setIcon(sf::Vector2u{64u, 64u}, icon.data());
	std::vector<std::uint8_t> logo = drawLogo(128);
	logoReady_ = logo_.resize(sf::Vector2u{128u, 128u});
	if (logoReady_) {
		logo_.update(logo.data());
		logo_.setSmooth(true);
	}
	imguiReady_ = ImGui::SFML::Init(window_, false);
	ImGui::GetIO().IniFilename = nullptr;
	theme::apply();
	loadFonts();
	dialogDir_ = examplesDir();
	std::error_code error;
	for (const auto& entry : std::filesystem::directory_iterator(examplesDir(), error)) {
		if (entry.path().extension() == ".json") {
			exampleFiles_.push_back(entry.path());
		}
	}
	std::ranges::sort(exampleFiles_);
	std::filesystem::path settings = logic::settingsFolder();
	learn_.emplace(dataDir("lessons"), settings.empty() ? settings : settings / "progress.json");
}

App::~App() {
	if (imguiReady_) {
		ImGui::SFML::Shutdown();
	}
}

void App::loadFonts() {
	ImGuiIO& io = ImGui::GetIO();
	const char* regular = firstExisting({"C:/Windows/Fonts/segoeui.ttf", "/System/Library/Fonts/SFNS.ttf",
	                                     "/System/Library/Fonts/Helvetica.ttc",
	                                     "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
	                                     "/usr/share/fonts/TTF/DejaVuSans.ttf"});
	std::vector<ImFont*> canvas;
	if (regular != nullptr && io.Fonts->AddFontFromFileTTF(regular, 17.f) != nullptr) {
		// Copies for the canvas, so that its text is sharp at every zoom: never drawn larger, nor at
		// less than half their size (up to the largest)
		for (float size : {12.f, 22.f, 42.f, 80.f}) {
			canvas.push_back(io.Fonts->AddFontFromFileTTF(regular, size));
		}
		smallFont_ = io.Fonts->AddFontFromFileTTF(regular, 14.f);
	} else {
		io.Fonts->AddFontDefault();
	}
	if (!ImGui::SFML::UpdateFontTexture()) {
		io.Fonts->Clear();
		io.Fonts->AddFontDefault();
		canvas.clear();
		smallFont_ = nullptr;
		(void)ImGui::SFML::UpdateFontTexture();
	}
	if (auto& texture = ImGui::SFML::GetFontTexture()) {
		texture->setSmooth(true); // the canvas draws text at any size
	}
	setCanvasFonts(std::move(canvas));
}

std::filesystem::path App::examplesDir() const {
	return dataDir("examples");
}

std::filesystem::path App::dataDir(const char* name) const {
	// Next to the program, in an install's share folder (and an AppImage), in the macOS app bundle's
	// Resources, or the working folder (a source checkout)
	std::error_code error;
	for (const std::filesystem::path& dir :
	     {programDir_ / name, programDir_ / ".." / "share" / "logicsim" / name,
	      programDir_ / ".." / "Resources" / name, std::filesystem::current_path() / name}) {
		if (std::filesystem::is_directory(dir, error)) {
			return std::filesystem::weakly_canonical(dir, error);
		}
	}
	return std::filesystem::current_path(error);
}

void App::updateTitle() {
	std::string name =
	    editor_.path().empty() ? editor_.document().main.name : editor_.path().filename().string();
	std::string title = std::format("{}{} - LogicSim", name, editor_.modified() ? " *" : "");
	if (title != title_) {
		title_ = title;
		window_.setTitle(title);
	}
}

// ------------------------------------------------------------------------------------- Files

void App::guarded(std::function<void()> action) {
	if (editor_.modified()) {
		pendingAction_ = std::move(action);
		confirmOpen_ = true;
	} else {
		action();
	}
}

void App::showMessage(std::string text) {
	message_ = std::move(text);
	messageOpen_ = true;
}

void App::startLesson(const std::string& id, bool ask) {
	auto start = [this, id] {
		const logic::Lesson* lesson = learn_->course().find(id);
		if (lesson == nullptr) {
			return;
		}
		int step = LessonPanel::resumeStep(*lesson, learn_->progress().of(id));
		editor_.load(LessonPanel::resumeCircuit(*lesson, step), lesson->title);
		editor_.setLocked({lesson->locked.begin(), lesson->locked.end()});
		lesson_.emplace(*lesson, step);
		panels_.setOpen(PanelSide::Right, true); // the lesson is read there
	};
	if (ask) {
		guarded(start);
	} else {
		start();
	}
}

void App::startTour() {
	tour_.start();
	// It points at parts in both panels
	panels_.setOpen(PanelSide::Left, true);
	panels_.setOpen(PanelSide::Right, true);
	search_.clear();
	// It opens by itself only until it was shown once
	if (!learn_->progress().tourSeen) {
		learn_->progress().tourSeen = true;
		learn_->saveProgress();
	}
}

TourState App::tourState() const {
	TourState state;
	const logic::Circuit& circuit = editor_.document().main;
	for (const logic::Component& c : circuit.components) {
		if (c.kind == logic::Kind::Switch) {
			state.switches++;
		} else if (c.kind == logic::Kind::Led) {
			state.leds++;
			state.ledLit = state.ledLit || (editor_.editPath().empty() && editor_.pinValue(c.id, 0).isOne());
		}
	}
	state.wires = static_cast<int>(circuit.wires.size());
	state.running = editor_.running();
	return state;
}

void App::lessonAction(LessonPanel::Action action) {
	switch (action) {
	case LessonPanel::Action::ShowSolution:
		if (const logic::Document* solution = lesson_->solution()) {
			editor_.replaceDocument(*solution);
		}
		break;
	case LessonPanel::Action::StartOver: {
		const logic::Lesson& lesson = lesson_->lesson();
		editor_.replaceDocument(lesson.start);
		lesson_.emplace(lesson, 0);
		break;
	}
	case LessonPanel::Action::NextLesson:
		startLesson(lesson_->nextLesson(), false);
		break;
	case LessonPanel::Action::OpenCourse:
		learn_->open();
		break;
	case LessonPanel::Action::Close:
		lesson_.reset();
		editor_.setLocked({});
		break;
	case LessonPanel::Action::None:
		break;
	}
}

void App::focusSearch() {
	panels_.setOpen(PanelSide::Left, true);
	searchFocus_ = true;
}

void App::openFile(const std::filesystem::path& path) {
	std::string error;
	if (!editor_.open(path, error)) {
		showMessage(error);
		return;
	}
	lesson_.reset();
	dialogDir_ = path.parent_path();
	if (!editor_.loadWarnings.empty()) {
		std::string text = "Some parts of the file were skipped:\n";
		for (const std::string& w : editor_.loadWarnings) {
			text += "  " + w + "\n";
		}
		showMessage(text);
	}
}

void App::importChips(const std::filesystem::path& path) {
	logic::LoadResult loaded = logic::loadFile(path);
	if (!loaded.ok) {
		showMessage(loaded.error);
		return;
	}
	dialogDir_ = path.parent_path();
	if (loaded.document.library.chips.empty()) {
		showMessage(std::format("{} has no chips.", path.filename().string()));
		return;
	}
	std::string text;
	for (const std::string& line : editor_.importChips(loaded.document.library)) {
		text += line + "\n";
	}
	for (const std::string& w : loaded.warnings) {
		text += "  " + w + "\n";
	}
	showMessage(text);
}

void App::saveOrAsk() {
	if (editor_.path().empty()) {
		showFileDialog(FileTask::Save);
		return;
	}
	std::string error;
	if (!editor_.save(editor_.path(), error)) {
		showMessage(error);
	}
}

void App::showFileDialog(FileTask task) {
	fileDialogOpen_ = true;
	fileTask_ = task;
	if (!editor_.path().empty()) {
		dialogDir_ = editor_.path().parent_path();
	}
	switch (task) {
	case FileTask::Open:
	case FileTask::ImportChips:
		dialogName_.clear();
		break;
	case FileTask::Save:
		dialogName_ = editor_.path().empty() ? editor_.document().main.name + ".json"
		                                     : editor_.path().filename().string();
		break;
	case FileTask::ExportChips:
		dialogName_ = "chips.json";
		break;
	case FileTask::SaveImage:
		dialogName_ = editor_.document().main.name + ".png";
		break;
	}
}

void App::fileDialog() {
	if (fileDialogOpen_) {
		ImGui::OpenPopup("File");
		fileDialogOpen_ = false;
	}
	ImVec2 size{620.f, 460.f};
	ImGui::SetNextWindowSize(size, ImGuiCond_Appearing);
	ImGui::SetNextWindowPos(ImGui::GetMainViewport()->GetCenter(), ImGuiCond_Appearing, {0.5f, 0.5f});
	theme::FadeIn fade("File");
	if (!ImGui::BeginPopupModal("File", nullptr, ImGuiWindowFlags_NoSavedSettings)) {
		return;
	}
	bool image = fileTask_ == FileTask::SaveImage;
	bool saving = fileTask_ == FileTask::Save || fileTask_ == FileTask::ExportChips || image;
	const char* extension = image ? ".png" : ".json";
	const char* title = "Open circuit";
	const char* action = "Open";
	switch (fileTask_) {
	case FileTask::Open:
		break;
	case FileTask::Save:
		title = "Save circuit";
		action = "Save";
		break;
	case FileTask::ImportChips:
		title = "Import the chips of a circuit or chip library file";
		action = "Import";
		break;
	case FileTask::ExportChips:
		title = "Export all chips as a chip library";
		action = "Export";
		break;
	case FileTask::SaveImage:
		title = "Save the circuit as an image";
		action = "Save";
		break;
	}
	ImGui::Text("%s", title);
	ImGui::TextDisabled("%s", dialogDir_.string().c_str());
	if (theme::button("Up") && dialogDir_.has_parent_path()) {
		dialogDir_ = dialogDir_.parent_path();
	}
	ImGui::SameLine();
	if (theme::button("Examples")) {
		dialogDir_ = examplesDir();
	}

	std::filesystem::path chosen;
	ImGui::BeginChild("files", {0.f, -ImGui::GetFrameHeightWithSpacing() * 2.2f}, ImGuiChildFlags_Borders);
	std::error_code error;
	std::vector<std::filesystem::directory_entry> entries;
	for (const auto& entry : std::filesystem::directory_iterator(dialogDir_, error)) {
		std::error_code e;
		if (entry.is_directory(e) || entry.path().extension() == extension) {
			entries.push_back(entry);
		}
	}
	std::ranges::sort(entries, [](const auto& a, const auto& b) {
		std::error_code e;
		bool da = a.is_directory(e), db = b.is_directory(e);
		return da != db ? da : a.path().filename() < b.path().filename();
	});
	for (const auto& entry : entries) {
		std::error_code e;
		bool dir = entry.is_directory(e);
		std::string name = entry.path().filename().string();
		std::string label = dir ? "[" + name + "]" : name;
		if (ImGui::Selectable(label.c_str(), !dir && name == dialogName_,
		                      ImGuiSelectableFlags_AllowDoubleClick)) {
			if (dir) {
				dialogDir_ = entry.path();
			} else {
				dialogName_ = name;
				if (ImGui::IsMouseDoubleClicked(ImGuiMouseButton_Left)) {
					chosen = entry.path();
				}
			}
		}
	}
	ImGui::EndChild();

	ImGui::SetNextItemWidth(-200.f);
	bool enter = ImGui::InputText("##name", &dialogName_, ImGuiInputTextFlags_EnterReturnsTrue);
	ImGui::SameLine();
	if (theme::button(action, {90.f, 0.f}) || enter) {
		if (!dialogName_.empty()) {
			chosen = dialogDir_ / dialogName_;
		}
	}
	ImGui::SameLine();
	if (theme::button("Cancel", {90.f, 0.f}) ||
	    (ImGui::IsKeyPressed(ImGuiKey_Escape) && !ImGui::IsPopupOpen("Replace file"))) {
		ImGui::CloseCurrentPopup();
	}
	bool done = false;
	if (!chosen.empty()) {
		if (saving) {
			if (chosen.extension() != extension) {
				chosen += extension;
			}
			std::error_code e;
			bool current = fileTask_ == FileTask::Save && chosen == editor_.path();
			if (!current && std::filesystem::exists(chosen, e)) {
				replacePath_ = chosen;
				ImGui::OpenPopup("Replace file");
			} else {
				saveTo(chosen);
				done = true;
			}
		} else if (fileTask_ == FileTask::ImportChips) {
			importChips(chosen);
			done = true;
		} else {
			openFile(chosen);
			done = true;
		}
	}
	ImGui::SetNextWindowPos(ImGui::GetMainViewport()->GetCenter(), ImGuiCond_Appearing, {0.5f, 0.5f});
	if (ImGui::BeginPopupModal("Replace file", nullptr, ImGuiWindowFlags_AlwaysAutoResize)) {
		ImGui::Text("%s already exists. Replace it?", replacePath_.filename().string().c_str());
		ImGui::Spacing();
		if (theme::button("Replace", {110.f, 0.f})) {
			ImGui::CloseCurrentPopup();
			saveTo(replacePath_);
			done = true;
		}
		ImGui::SameLine();
		if (theme::button("Cancel", {110.f, 0.f}) || ImGui::IsKeyPressed(ImGuiKey_Escape)) {
			ImGui::CloseCurrentPopup();
		}
		ImGui::EndPopup();
	}
	if (done) {
		ImGui::CloseCurrentPopup();
	}
	ImGui::EndPopup();
}

// What the window shows, as a PNG
bool App::capture(const std::filesystem::path& path) {
	sf::Texture texture(window_.getSize());
	texture.update(window_);
	// Opaque: what was drawn half transparent left its alpha in the window's pixels
	sf::Image image = texture.copyToImage();
	for (unsigned y = 0; y < image.getSize().y; y++) {
		for (unsigned x = 0; x < image.getSize().x; x++) {
			sf::Color color = image.getPixel({x, y});
			color.a = 255;
			image.setPixel({x, y}, color);
		}
	}
	return image.saveToFile(path);
}

void App::clearWindow() {
	const ImVec4 color = theme::vec(theme::BG);
	auto channel = [](float value) { return static_cast<std::uint8_t>(std::lround(value * 255.f)); };
	window_.clear(sf::Color(channel(color.x), channel(color.y), channel(color.z)));
}

// Draws a frame of the circuit alone and saves it; the user never sees that frame
bool App::savePicture(const std::filesystem::path& path) {
	const auto size = sf::Vector2f(window_.getSize());
	editor_.drawPicture(ImGui::GetBackgroundDrawList(), {0.f, 0.f}, {size.x, size.y});
	clearWindow();
	ImGui::SFML::Render(window_);
	return capture(path);
}

void App::saveTo(const std::filesystem::path& path) {
	if (fileTask_ == FileTask::SaveImage) {
		picturePath_ = path; // at the next frame, without this dialog
		dialogDir_ = path.parent_path();
		return;
	}
	std::string error;
	bool ok = fileTask_ == FileTask::ExportChips
	              ? logic::saveFile(path, logic::saveLibrary(editor_.document().library), error)
	              : editor_.save(path, error);
	if (!ok) {
		showMessage(error);
	}
	dialogDir_ = path.parent_path();
}
void App::chipDialog() {
	if (chipDialogOpen_) {
		ImGui::OpenPopup("New chip");
		chipDialogOpen_ = false;
	}
	ImGui::SetNextWindowPos(ImGui::GetMainViewport()->GetCenter(), ImGuiCond_Appearing, {0.5f, 0.5f});
	theme::FadeIn fade("New chip");
	if (!ImGui::BeginPopupModal("New chip", nullptr, ImGuiWindowFlags_AlwaysAutoResize)) {
		return;
	}
	ImGui::PushTextWrapPos(420.f);
	ImGui::TextWrapped("The selected parts become a chip. Its input and output pins are the pins of the "
	                   "chip (top to bottom, named by their labels). The circuit itself stays as it is; "
	                   "place the chip from the toolbox.");
	ImGui::PopTextWrapPos();
	ImGui::Spacing();
	if (ImGui::IsWindowAppearing()) {
		ImGui::SetKeyboardFocusHere();
	}
	ImGui::SetNextItemWidth(260.f);
	bool enter = ImGui::InputText("Name", &newChipName_, ImGuiInputTextFlags_EnterReturnsTrue);
	ImGui::ColorEdit3("Colour", newChipColor_, ImGuiColorEditFlags_NoInputs);
	ImGui::InputTextMultiline("Description", &newChipDescription_, ImVec2{260.f, 60.f});
	if (!newChipError_.empty()) {
		ImGui::TextColored(theme::vec(theme::DANGER), "%s", newChipError_.c_str());
	}
	ImGui::Spacing();
	if (theme::button("Create", {110.f, 0.f}) || enter) {
		auto channel = [](float v) { return static_cast<int>(std::lround(std::clamp(v, 0.f, 1.f) * 255.f)); };
		std::string color = std::format("#{:02x}{:02x}{:02x}", channel(newChipColor_[0]),
		                                channel(newChipColor_[1]), channel(newChipColor_[2]));
		newChipError_ = editor_.createChip(newChipName_, color, newChipDescription_);
		if (newChipError_.empty()) {
			ImGui::CloseCurrentPopup();
		}
	}
	ImGui::SameLine();
	if (theme::button("Cancel", {110.f, 0.f}) || ImGui::IsKeyPressed(ImGuiKey_Escape)) {
		ImGui::CloseCurrentPopup();
	}
	ImGui::EndPopup();
}

void App::breadcrumbs(ImVec2 at) {
	const std::vector<std::string>& path = editor_.editPath();
	if (path.empty()) {
		return;
	}
	ImGui::SetNextWindowPos(at);
	ImGui::SetNextWindowBgAlpha(0.92f);
	ImGui::Begin("Breadcrumbs", nullptr,
	             ImGuiWindowFlags_NoDecoration | ImGuiWindowFlags_AlwaysAutoResize |
	                 ImGuiWindowFlags_NoSavedSettings | ImGuiWindowFlags_NoFocusOnAppearing |
	                 ImGuiWindowFlags_NoNav | ImGuiWindowFlags_NoMove);
	// Each level above the chip being edited is a button that goes back to it
	size_t target = path.size();
	std::string main = editor_.document().main.name.empty() ? "Circuit" : editor_.document().main.name;
	if (ImGui::SmallButton(main.c_str())) {
		target = 0;
	}
	for (size_t i = 0; i < path.size(); i++) {
		ImGui::SameLine();
		ImGui::TextDisabled(">");
		ImGui::SameLine();
		if (i + 1 == path.size()) {
			ImGui::Text("%s", path[i].c_str());
		} else if (ImGui::SmallButton(std::format("{}##level{}", path[i], i).c_str())) {
			target = i + 1;
		}
	}
	ImGui::SameLine();
	ImGui::TextDisabled("   editing a chip: changes apply to every instance");
	ImGui::End();
	if (target < path.size()) {
		editor_.leaveTo(target);
	}
}

void App::confirmDialog() {
	if (confirmOpen_) {
		ImGui::OpenPopup("Unsaved changes");
		confirmOpen_ = false;
	}
	ImGui::SetNextWindowPos(ImGui::GetMainViewport()->GetCenter(), ImGuiCond_Appearing, {0.5f, 0.5f});
	theme::FadeIn fade("Unsaved changes");
	if (ImGui::BeginPopupModal("Unsaved changes", nullptr, ImGuiWindowFlags_AlwaysAutoResize)) {
		ImGui::Text("The circuit has unsaved changes. Discard them?");
		ImGui::Spacing();
		if (theme::button("Discard", {110.f, 0.f})) {
			ImGui::CloseCurrentPopup();
			if (pendingAction_) {
				pendingAction_();
			}
			pendingAction_ = nullptr;
		}
		ImGui::SameLine();
		if (theme::button("Cancel", {110.f, 0.f}) || ImGui::IsKeyPressed(ImGuiKey_Escape)) {
			ImGui::CloseCurrentPopup();
			pendingAction_ = nullptr;
		}
		ImGui::EndPopup();
	}
}

void App::messageDialog() {
	if (messageOpen_) {
		ImGui::OpenPopup("Message");
		messageOpen_ = false;
	}
	ImGui::SetNextWindowPos(ImGui::GetMainViewport()->GetCenter(), ImGuiCond_Appearing, {0.5f, 0.5f});
	theme::FadeIn fade("Message");
	if (ImGui::BeginPopupModal("Message", nullptr, ImGuiWindowFlags_AlwaysAutoResize)) {
		ImGui::TextUnformatted(message_.c_str());
		if (theme::button("OK", {110.f, 0.f}) || ImGui::IsKeyPressed(ImGuiKey_Enter)) {
			ImGui::CloseCurrentPopup();
		}
		ImGui::EndPopup();
	}
}

// ------------------------------------------------------------------------------------ Panels

std::vector<Menu> App::menus() {
	const bool selection = editor_.hasSelection();
	const bool one = editor_.selection().size() == 1 && editor_.canEditText(*editor_.selection().begin());
	const MenuItem line;
	std::vector<MenuItem> examples;
	for (const std::filesystem::path& file : exampleFiles_) {
		examples.push_back({.label = file.stem().string(),
		                    .action = [this, file] { guarded([this, file] { openFile(file); }); }});
	}
	return {
	    {"File",
	     {{.label = "New", .shortcut = "Ctrl+N", .action = [this] { newCircuit(); }},
	      {.label = "Open...",
	       .shortcut = "Ctrl+O",
	       .action = [this] { guarded([this] { showFileDialog(FileTask::Open); }); }},
	      {.label = "Examples", .enabled = !examples.empty(), .items = examples},
	      line,
	      {.label = "Save", .shortcut = "Ctrl+S", .action = [this] { saveOrAsk(); }},
	      {.label = "Save as...",
	       .shortcut = "Ctrl+Shift+S",
	       .action = [this] { showFileDialog(FileTask::Save); }},
	      {.label = "Save as image...",
	       .action = [this] { showFileDialog(FileTask::SaveImage); },
	       .enabled = !editor_.circuit().components.empty(),
	       .tooltip = "The whole circuit as a PNG picture, as large as this window"},
	      line,
	      {.label = "Import chips...",
	       .action = [this] { showFileDialog(FileTask::ImportChips); },
	       .tooltip = "Add the chips of another circuit or chip library file"},
	      {.label = "Export chips...",
	       .action = [this] { showFileDialog(FileTask::ExportChips); },
	       .enabled = !editor_.document().library.chips.empty(),
	       .tooltip = "Save all chips of this circuit as a chip library"},
	      line,
	      {.label = "Quit",
	       .shortcut = "Ctrl+Q",
	       .action = [this] { guarded([this] { window_.close(); }); }}}},
	    {"Edit",
	     {{.label = "Undo",
	       .shortcut = "Ctrl+Z",
	       .action = [this] { editor_.undo(); },
	       .enabled = editor_.canUndo()},
	      {.label = "Redo",
	       .shortcut = "Ctrl+Y",
	       .action = [this] { editor_.redo(); },
	       .enabled = editor_.canRedo()},
	      line,
	      {.label = "Cut", .shortcut = "Ctrl+X", .action = [this] { editor_.cut(); }, .enabled = selection},
	      {.label = "Copy",
	       .shortcut = "Ctrl+C",
	       .action = [this] { editor_.copySelection(); },
	       .enabled = selection},
	      {.label = "Paste",
	       .shortcut = "Ctrl+V",
	       .action = [this] { editor_.paste(); },
	       .enabled = editor_.canPaste()},
	      {.label = "Duplicate",
	       .shortcut = "Ctrl+D",
	       .action = [this] { editor_.duplicate(); },
	       .enabled = selection},
	      {.label = "Delete",
	       .shortcut = "Del",
	       .action = [this] { editor_.deleteSelection(); },
	       .enabled = selection},
	      {.label = "Rotate",
	       .shortcut = "R",
	       .action = [this] { editor_.rotateSelection(); },
	       .enabled = selection || editor_.placing()},
	      {.label = "Edit label", .shortcut = "F2", .action = [this] { editor_.editText(); }, .enabled = one},
	      line,
	      {.label = "Tidy wires",
	       .action = [this] { editor_.tidyWires(); },
	       .enabled = editor_.canTidy(),
	       .tooltip = "Route the selected wires (and the wires between selected parts) again, around parts "
	                  "and other signals' wires"},
	      {.label = "Select all", .shortcut = "Ctrl+A", .action = [this] { editor_.selectAll(); }}}},
	    {"Simulation",
	     {{.label = editor_.running() ? "Pause" : "Run",
	       .shortcut = "Space",
	       .action = [this] { editor_.setRunning(!editor_.running()); }},
	      {.label = "Step one tick", .shortcut = ".", .action = [this] { editor_.stepTick(); }},
	      {.label = "Step one event", .action = [this] { editor_.stepEvent(); }},
	      {.label = "Reset (power on)", .action = [this] { editor_.resetSimulation(); }}}},
	    {"View",
	     {{.label = "Fit circuit", .shortcut = "F", .action = [this] { editor_.fitView(); }},
	      {.label = "Zoom in", .shortcut = "+", .action = [this] { editor_.zoomBy(1.25f); }},
	      {.label = "Zoom out", .shortcut = "-", .action = [this] { editor_.zoomBy(0.8f); }},
	      {.label = "Zoom to 100%",
	       .shortcut = "0",
	       .action = [this] { editor_.zoomBy(1.f / editor_.camera().zoom); }},
	      line,
	      {.label = "Overview of large circuits",
	       .action =
	           [this] {
		           settings_.minimap = !settings_.minimap;
		           saveSettings();
	           },
	       .checked = settings_.minimap,
	       .tooltip = "A small map in the corner while part of the circuit is out of view"},
	      {.label = "Light theme",
	       .action =
	           [this] {
		           settings_.light = !settings_.light;
		           theme::setLight(settings_.light);
		           theme::apply();
		           saveSettings();
	           },
	       .checked = settings_.light},
	      line,
	      {.label = "Timing diagram",
	       .action = [this] { timing_.open = !timing_.open; },
	       .checked = timing_.open,
	       .tooltip = "Chosen signals over time, under the canvas"},
	      {.label = "Toolbox",
	       .shortcut = "T",
	       .action = [this] { panels_.toggle(PanelSide::Left); },
	       .checked = panels_.open(PanelSide::Left)},
	      {.label = "Properties",
	       .shortcut = "P",
	       .action = [this] { panels_.toggle(PanelSide::Right); },
	       .checked = panels_.open(PanelSide::Right)},
	      {.label = "Search parts", .shortcut = "S", .action = [this] { focusSearch(); }}}},
	    {"Tools",
	     {{.label = "All commands...", .shortcut = "Ctrl+K", .action = [this] { openCommands(); }},
	      {.label = "Truth table...",
	       .shortcut = "Ctrl+T",
	       .action = [this] { openTruthTable(); },
	       .tooltip = "Every combination of the inputs and what the outputs show (of the selected parts, "
	                  "if any are selected)"}}},
	    {"Help",
	     {{.label = "Learn...", .shortcut = "F1", .action = [this] { learn_->open(); }},
	      {.label = "Tour of the window", .action = [this] { startTour(); }},
	      line,
	      {.label = "Keyboard and mouse...", .shortcut = "?", .action = [this] { shortcutsOpen_ = true; }},
	      {.label = "About LogicSim", .action = [this] { aboutOpen_ = true; }}}},
	};
}

void App::newCircuit() {
	guarded([this] {
		editor_.newDocument();
		lesson_.reset();
	});
}

void App::menuBar() {
	if (!ImGui::BeginMainMenuBar()) {
		return;
	}
	menuHeight_ = ImGui::GetWindowSize().y;
	std::function<void()> picked;
	auto draw = [&](auto&& self, const std::vector<MenuItem>& items) -> void {
		for (const MenuItem& item : items) {
			if (!item.items.empty()) {
				if (ImGui::BeginMenu(item.label.c_str(), item.enabled)) {
					self(self, item.items);
					ImGui::EndMenu();
				}
			} else if (item.label.empty()) {
				ImGui::Separator();
			} else {
				const char* shortcut = item.shortcut.empty() ? nullptr : item.shortcut.c_str();
				if (ImGui::MenuItem(item.label.c_str(), shortcut, item.checked, item.enabled)) {
					picked = item.action;
				}
				if (!item.tooltip.empty()) {
					ImGui::SetItemTooltip("%s", item.tooltip.c_str());
				}
			}
		}
	};
	for (const Menu& menu : menus()) {
		if (ImGui::BeginMenu(menu.label.c_str())) {
			draw(draw, menu.items);
			ImGui::EndMenu();
		}
	}
	ImGui::EndMainMenuBar();
	if (picked) {
		picked();
	}
}

void App::openCommands(std::string query) {
	std::vector<Command> commands = menuCommands(menus());
	std::erase_if(commands, [](const Command& c) { return c.title == "All commands"; });
	for (const logic::KindInfo& kind : logic::allKinds()) {
		if (kind.kind != logic::Kind::Chip) {
			commands.push_back(
			    {std::string(kind.name), "Place", "", [this, k = kind.kind] { editor_.startPlacing(k); }});
		}
	}
	for (const auto& [name, chip] : editor_.document().library.chips) {
		if (editor_.canPlace(name)) {
			commands.push_back({name, "Place chip", "", [this, name] { editor_.startPlacingChip(name); }});
		}
	}
	for (const Component& c : editor_.circuit().components) {
		if (!c.label.empty()) {
			commands.push_back({c.label, "Go to", "", [this, id = c.id] { editor_.goTo(id); }});
		}
	}
	for (const logic::Lesson& lesson : learn_->course().lessons) {
		commands.push_back({lesson.title, "Lesson", "", [this, id = lesson.id] { startLesson(id); }});
	}
	commandList_.open(std::move(commands), std::move(query));
}

void App::saveSettings() {
	if (!settingsFile_.empty()) {
		(void)logic::saveSettingsFile(settingsFile_, settings_); // else they last until the app is closed
	}
}

// The overview and the zoom, in the corner of the canvas
void App::corner(ImVec2 canvasMax) {
	constexpr float MARGIN = 14.f, WIDTH = 200.f, HEIGHT = 132.f, ZOOM_HEIGHT = 30.f;
	constexpr ImGuiWindowFlags FLAGS =
	    ImGuiWindowFlags_NoDecoration | ImGuiWindowFlags_NoMove | ImGuiWindowFlags_NoSavedSettings |
	    ImGuiWindowFlags_NoBringToFrontOnFocus | ImGuiWindowFlags_NoFocusOnAppearing |
	    ImGuiWindowFlags_NoNav | ImGuiWindowFlags_NoBackground;
	const ImVec2 corner{canvasMax.x - MARGIN - 8.f, canvasMax.y - MARGIN};
	ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, {0.f, 0.f});
	ImGui::PushStyleVar(ImGuiStyleVar_WindowMinSize, {1.f, 1.f});
	ImGui::PushStyleVar(ImGuiStyleVar_ItemSpacing, {0.f, 0.f});

	constexpr float BUTTON = 32.f, PERCENT = 60.f;
	const ImVec2 zoomMin{corner.x - 2 * BUTTON - PERCENT, corner.y - ZOOM_HEIGHT};
	place(zoomMin.x, zoomMin.y, 2 * BUTTON + PERCENT, ZOOM_HEIGHT);
	ImGui::Begin("Zoom", nullptr, FLAGS);
	ImGui::GetWindowDrawList()->AddRectFilled(zoomMin, corner, theme::RAISED, theme::RADIUS);
	ImGui::PushStyleColor(ImGuiCol_Button, {0.f, 0.f, 0.f, 0.f});
	if (ImGui::Button("-", {BUTTON, ZOOM_HEIGHT})) {
		editor_.zoomBy(0.8f);
	}
	ImGui::SameLine();
	const std::string percent = std::format("{:.0f}%##percent", editor_.camera().zoom * 100.f);
	if (ImGui::Button(percent.c_str(), {PERCENT, ZOOM_HEIGHT})) {
		editor_.zoomBy(1.f / editor_.camera().zoom);
	}
	ImGui::SameLine();
	if (ImGui::Button("+", {BUTTON, ZOOM_HEIGHT})) {
		editor_.zoomBy(1.25f);
	}
	ImGui::PopStyleColor();
	ImGui::GetWindowDrawList()->AddRect(zoomMin, corner, theme::LINE, theme::RADIUS);
	ImGui::End();

	const bool wanted = settings_.minimap && editor_.partsOutOfView();
	minimapShown_ = theme::approach(minimapShown_, wanted ? 1.f : 0.f);
	if (minimapShown_ > 0.f) {
		const ImVec2 min{corner.x - WIDTH, zoomMin.y - 10.f - HEIGHT}, max{corner.x, zoomMin.y - 10.f};
		place(min.x, min.y, WIDTH, HEIGHT);
		ImGui::PushStyleVar(ImGuiStyleVar_Alpha, minimapShown_);
		ImGui::Begin("Overview", nullptr, FLAGS | (wanted ? 0 : ImGuiWindowFlags_NoInputs));
		ImGui::InvisibleButton("map", {WIDTH, HEIGHT});
		if (ImGui::IsItemActive()) {
			editor_.minimapClicked(min, max, ImGui::GetMousePos());
		}
		editor_.drawMinimap(ImGui::GetWindowDrawList(), min, max);
		ImGui::End();
		ImGui::PopStyleVar();
	}
	ImGui::PopStyleVar(3);
}

void App::contextMenu() {
	if (std::optional<Editor::Context> context = editor_.takeContext()) {
		context_ = *context;
		ImGui::OpenPopup("context menu");
	}
	ImGui::SetNextWindowPos(editor_.camera().toScreen(context_.world), ImGuiCond_Appearing);
	theme::FadeIn fade("context menu");
	if (!ImGui::BeginPopup("context menu")) {
		return;
	}
	const bool inChip = !editor_.editPath().empty();
	auto showSignal = [&](auto add) {
		if (ImGui::MenuItem("Show in timing diagram", nullptr, false, !inChip)) {
			add();
			timing_.open = true;
		}
		if (inChip && ImGui::IsItemHovered(ImGuiHoveredFlags_AllowWhenDisabled)) {
			ImGui::SetTooltip("The timing diagram shows the main circuit's signals");
		}
	};
	const std::set<int>& selection = editor_.selection();
	switch (context_.target) {
	case Editor::ContextTarget::Pin:
		showSignal([&] { editor_.addSignal(*context_.pin); });
		break;
	case Editor::ContextTarget::Wire:
		showSignal([&] { editor_.addSignal(*context_.pin); });
		if (ImGui::MenuItem("Tidy wire")) {
			editor_.tidyWires();
		}
		ImGui::Separator();
		if (ImGui::MenuItem("Delete", "Del")) {
			editor_.deleteSelection();
		}
		break;
	case Editor::ContextTarget::Empty:
		if (ImGui::MenuItem("Paste here", nullptr, false, editor_.canPaste())) {
			editor_.paste(context_.world);
		}
		if (ImGui::MenuItem("Select all", "Ctrl+A", false, !editor_.circuit().components.empty())) {
			editor_.selectAll();
		}
		ImGui::Separator();
		if (ImGui::MenuItem("Fit circuit", "F")) {
			editor_.fitView();
		}
		break;
	case Editor::ContextTarget::Part: {
		const Component* one = selection.size() == 1 ? editor_.circuit().find(*selection.begin()) : nullptr;
		const bool locked = std::ranges::all_of(selection, [&](int id) { return editor_.isLocked(id); });
		const logic::Kind kind = one != nullptr ? one->kind : logic::Kind::And;
		const int id = one != nullptr ? one->id : -1;
		if (kind == logic::Kind::Chip) {
			const std::string chip = one->props.chip;
			bool known = editor_.document().library.find(chip) != nullptr;
			if (ImGui::MenuItem("Open chip", nullptr, false, known)) {
				editor_.enterChip(chip);
				ImGui::EndPopup();
				return;
			}
		}
		if (one != nullptr) {
			const char* edit = kind == logic::Kind::Text     ? "Edit text"
			                   : kind == logic::Kind::Tunnel ? "Edit name"
			                                                 : "Edit label";
			if (ImGui::MenuItem(edit, "F2", false, !locked)) {
				editor_.editText();
			}
			if (kind != logic::Kind::Text && kind != logic::Kind::Tunnel) {
				showSignal([&] { editor_.addSignalOf(id); });
			}
		}
		if (ImGui::MenuItem("Rotate", "R", false, !locked && kind != logic::Kind::Text)) {
			editor_.rotateSelection();
		}
		ImGui::Separator();
		if (ImGui::MenuItem("Cut", "Ctrl+X", false, !locked)) {
			editor_.cut();
		}
		if (ImGui::MenuItem("Copy", "Ctrl+C")) {
			editor_.copySelection();
		}
		if (ImGui::MenuItem("Duplicate", "Ctrl+D")) {
			editor_.duplicate();
		}
		if (ImGui::MenuItem("Delete", "Del", false, !locked)) {
			editor_.deleteSelection();
		}
		if (selection.size() > 1) {
			ImGui::Separator();
			if (ImGui::MenuItem("New chip from selection...")) {
				newChip();
			}
		}
		break;
	}
	}
	ImGui::EndPopup();
}

void App::newChip() {
	newChipName_.clear();
	newChipDescription_.clear();
	newChipError_.clear();
	chipDialogOpen_ = true;
}

void App::openTruthTable() {
	const std::set<int>& selection = editor_.selection();
	std::vector<int> selected(selection.begin(), selection.end());
	std::string what = !selected.empty()                 ? "the selected parts"
	                   : !editor_.circuit().name.empty() ? editor_.circuit().name
	                                                     : "the circuit";
	truthTable_.open(editor_.circuit(), editor_.document().library, selected, what);
}

void App::aboutDialog() {
	if (aboutOpen_) {
		ImGui::OpenPopup("About LogicSim");
		aboutOpen_ = false;
	}
	ImGui::SetNextWindowPos(ImGui::GetMainViewport()->GetCenter(), ImGuiCond_Appearing, {0.5f, 0.5f});
	theme::FadeIn fade("About LogicSim");
	if (!ImGui::BeginPopupModal("About LogicSim", nullptr,
	                            ImGuiWindowFlags_AlwaysAutoResize | ImGuiWindowFlags_NoSavedSettings)) {
		return;
	}
	if (logoReady_) {
		ImGui::Image(logo_, sf::Vector2f{96.f, 96.f});
		ImGui::SameLine();
	}
	ImGui::BeginGroup();
	ImGui::Dummy({0.f, 14.f});
	ImGui::Text("LogicSim %s", std::string(version::NUMBER).c_str());
	ImGui::PushTextWrapPos(ImGui::GetCursorPosX() + 330.f);
	ImGui::TextWrapped("%s", std::string(version::DESCRIPTION).c_str());
	ImGui::PopTextWrapPos();
	ImGui::TextDisabled("%s", std::string(version::HOMEPAGE).c_str());
	ImGui::EndGroup();
	ImGui::Spacing();
	ImGui::TextDisabled("Built with SFML %d.%d, Dear ImGui %s and nlohmann/json", SFML_VERSION_MAJOR,
	                    SFML_VERSION_MINOR, IMGUI_VERSION);
	ImGui::Spacing();
	if (theme::button("Copy homepage link", {170.f, 0.f})) {
		ImGui::SetClipboardText(std::string(version::HOMEPAGE).c_str());
	}
	ImGui::SameLine();
	if (theme::button("Close", {110.f, 0.f}) || ImGui::IsKeyPressed(ImGuiKey_Escape) ||
	    ImGui::IsKeyPressed(ImGuiKey_Enter)) {
		ImGui::CloseCurrentPopup();
	}
	ImGui::EndPopup();
}

void App::toolbar(float y) {
	float width = static_cast<float>(window_.getSize().x);
	place(0.f, y, width, TOOLBAR_HEIGHT);
	ImGui::Begin("Toolbar", nullptr, PANEL_FLAGS | ImGuiWindowFlags_NoScrollbar);
	anchors_["toolbar"] = windowBox();
	if (theme::button(editor_.running() ? "Pause" : "Run", {90.f, 0.f}, theme::Style::Primary,
	                  editor_.running() ? theme::Icon::Pause : theme::Icon::Play)) {
		editor_.setRunning(!editor_.running());
	}
	anchors_["run"] = itemBox();
	ImGui::SetItemTooltip("Run or pause the simulation  (Space)");
	ImGui::SameLine();
	if (theme::button("Step tick", {0.f, 0.f}, theme::Style::Plain, theme::Icon::StepTick)) {
		editor_.stepTick();
	}
	ImGui::SetItemTooltip("Advance time by one tick  (.)");
	ImGui::SameLine();
	if (theme::button("Step event", {0.f, 0.f}, theme::Style::Plain, theme::Icon::StepEvent)) {
		editor_.stepEvent();
	}
	ImGui::SetItemTooltip("Process a single signal change");
	ImGui::SameLine();
	if (theme::button("Reset", {0.f, 0.f}, theme::Style::Plain, theme::Icon::Reset)) {
		editor_.resetSimulation();
	}
	ImGui::SetItemTooltip("Power on again: every wire unknown, stored values 0");
	ImGui::SameLine();
	ImGui::SetNextItemWidth(220.f);
	ImGui::SliderFloat("##speed", &editor_.ticksPerSecond, 1.f, 100000.f, "%.0f ticks/s",
	                   ImGuiSliderFlags_Logarithmic);
	ImGui::SetItemTooltip(
	    "Simulation speed. Each gate delays its output by its delay (1 tick by default), so at low "
	    "speed you can watch signals travel.");
	ImGui::SameLine();
	ImGui::TextDisabled("t = %llu", static_cast<unsigned long long>(editor_.time()));
	if (editor_.oscillating()) {
		ImGui::SameLine();
		ImGui::TextColored(theme::vec(theme::WARNING), "Does not settle (oscillating)");
	}
	// Fit, Learn and Exit at the right end; Exit asks first when there are unsaved changes
	const float fitWidth = 70.f, learnWidth = 90.f, exitWidth = 64.f;
	ImGui::SameLine();
	ImGui::SetCursorPosX(ImGui::GetCursorPosX() +
	                     std::max(0.f, ImGui::GetContentRegionAvail().x - fitWidth - learnWidth - exitWidth -
	                                       2 * ImGui::GetStyle().ItemSpacing.x));
	if (theme::button("Fit", {fitWidth, 0.f}, theme::Style::Plain, theme::Icon::Fit)) {
		editor_.fitView();
	}
	ImGui::SetItemTooltip("Fit the circuit in view  (F)");
	ImGui::SameLine();
	if (theme::button("Learn", {learnWidth, 0.f}, theme::Style::Go, theme::Icon::Learn)) {
		learn_->open();
	}
	anchors_["learn"] = itemBox();
	ImGui::SetItemTooltip("Lessons from the ground up, with your progress  (F1)");
	ImGui::SameLine();
	if (theme::button("Exit", {exitWidth, 0.f}, theme::Style::Danger)) {
		guarded([this] { window_.close(); });
	}
	ImGui::SetItemTooltip("Close LogicSim  (Ctrl+Q)");
	ImGui::GetWindowDrawList()->AddLine({0.f, y + TOOLBAR_HEIGHT - 1.f}, {width, y + TOOLBAR_HEIGHT - 1.f},
	                                    theme::LINE);
	ImGui::End();
}

bool App::toolboxSection(const std::string& title, ImU32 hue) {
	ImGuiID id = ImGui::GetID(title.c_str());
	bool* open = ImGui::GetStateStorage()->GetBoolRef(id, true);
	float height = ImGui::GetFrameHeight();
	if (ImGui::InvisibleButton(title.c_str(), {ImGui::GetContentRegionAvail().x, height})) {
		*open = !*open;
	}
	float hot = theme::ease(id ^ 1u, ImGui::IsItemHovered() ? 1.f : 0.f);
	float turn = theme::ease(id ^ 2u, *open ? 1.f : 0.f);
	ImU32 ink = theme::mix(theme::MUTED, theme::TEXT, hot);
	ImVec2 a = ImGui::GetItemRectMin();
	// A chevron that turns from ">" (closed) to "v" (open)
	ImVec2 center{a.x + 7.f, a.y + height / 2};
	float angle = turn * 1.5708f, c = std::cos(angle), s = std::sin(angle);
	ImVec2 points[3] = {{-2.f, -4.f}, {2.f, 0.f}, {-2.f, 4.f}};
	for (ImVec2& p : points) {
		p = {center.x + p.x * c - p.y * s, center.y + p.x * s + p.y * c};
	}
	ImDrawList* list = ImGui::GetWindowDrawList();
	list->AddPolyline(points, 3, ink, 0, 1.6f);
	std::string upper = title;
	std::ranges::transform(upper, upper.begin(),
	                       [](unsigned char ch) { return static_cast<char>(std::toupper(ch)); });
	ImFont* font = smallFont_ != nullptr ? smallFont_ : ImGui::GetFont();
	float size = font->FontSize;
	list->AddCircleFilled({a.x + 21.f, a.y + height / 2}, 3.5f + 1.5f * hot, hue);
	list->AddText(font, size, {a.x + 32.f, std::floor(a.y + (height - size) / 2)}, ink, upper.c_str());
	return *open;
}

// Three to a row (or as many as fit): a picture of the part, drawn as on the canvas, and its name
void App::partTiles(const std::vector<const logic::KindInfo*>& kinds) {
	static const logic::Library none;
	constexpr float GAP = 6.f, SMALLEST = 74.f, PICTURE = 30.f, TOP = 7.f;
	const float available = ImGui::GetContentRegionAvail().x;
	const int columns = std::max(1, static_cast<int>((available + GAP) / (SMALLEST + GAP)));
	const float width =
	    std::floor((available - GAP * static_cast<float>(columns - 1)) / static_cast<float>(columns));
	ImFont* font = smallFont_ != nullptr ? smallFont_ : ImGui::GetFont();
	const float size = font->FontSize;
	auto measure = [&](const std::string& text) {
		return font->CalcTextSizeA(size, FLT_MAX, 0.f, text.c_str()).x;
	};
	// A name too wide for its tile takes two lines, and then every tile here has room for two
	auto lines = [&](const logic::KindInfo& kind) {
		std::string name(kind.name);
		size_t space = name.find_last_of(' ');
		if (measure(name) <= width - 6.f || space == std::string::npos) {
			return std::vector<std::string>{name};
		}
		return std::vector<std::string>{name.substr(0, space), name.substr(space + 1)};
	};
	size_t most = 1;
	for (const logic::KindInfo* kind : kinds) {
		most = std::max(most, lines(*kind).size());
	}
	const float height = TOP + PICTURE + 4.f + static_cast<float>(most) * size + 6.f;
	ImDrawList* list = ImGui::GetWindowDrawList();
	ImGui::PushStyleVar(ImGuiStyleVar_ItemSpacing, {GAP, GAP});
	int column = 0;
	for (const logic::KindInfo* kind : kinds) {
		if (column++ % columns != 0) {
			ImGui::SameLine();
		}
		std::string id(kind->id);
		if (ImGui::InvisibleButton(id.c_str(), {width, height})) {
			editor_.startPlacing(kind->kind);
		}
		anchors_[id] = itemBox();
		bool visible = ImGui::IsItemVisible();
		float hot = theme::ease(ImGui::GetID(id.c_str()), ImGui::IsItemHovered() ? 1.f : 0.f);
		ImVec2 a = ImGui::GetItemRectMin(), b = ImGui::GetItemRectMax();
		ImGui::SetItemTooltip("%s", std::string(kind->tooltip).c_str());
		if (!visible) {
			continue;
		}
		bool active = editor_.placingKind() == kind->kind;
		ImU32 hue = categoryColor(kind->category);
		list->AddRectFilled(a, b, active ? theme::ACCENT_DIM : theme::mix(theme::RAISED, hue, 0.22f * hot),
		                    theme::RADIUS);
		if (active) {
			list->AddRect(a, b, theme::SELECT, theme::RADIUS, 0, 1.5f);
		} else if (hot > 0.f) {
			list->AddRect(a, b, withAlpha(hue, 0.75f * hot), theme::RADIUS);
		}
		Component part{0, kind->kind, {}, 0, {}, logic::defaultProps(kind->kind)};
		if (kind->kind == logic::Kind::Text) {
			part.props.text = "Text";
		}
		ComponentSpec spec = logic::specOf(part, none);
		float w = static_cast<float>(spec.w), h = static_cast<float>(spec.h);
		float scale =
		    std::min({(width - 20.f) / (w + 0.5f), PICTURE / (h + 0.5f), 14.f}) * (1.f + 0.1f * hot);
		Camera camera;
		camera.zoom = scale / GRID;
		camera.offset = {(a.x + b.x - w * scale) / 2, a.y + TOP + (PICTURE - h * scale) / 2};
		drawComponent(list, camera, part, spec, Look{}, none);
		ImU32 ink = active ? theme::TEXT : theme::mix(theme::MUTED, theme::TEXT, hot);
		float y = a.y + TOP + PICTURE + 4.f;
		for (const std::string& line : lines(*kind)) {
			list->AddText(font, size, {std::floor((a.x + b.x - measure(line)) / 2), y}, ink, line.c_str());
			y += size;
		}
	}
	ImGui::PopStyleVar();
}

void App::toolbox(float y, float height) {
	if (panels_.shown(PanelSide::Left) == 0.f) {
		anchors_.erase("toolbox");
		return;
	}
	place(panels_.canvasLeft() - panels_.width(PanelSide::Left), y, panels_.width(PanelSide::Left), height);
	ImGui::Begin("Toolbox", nullptr, PANEL_FLAGS | ImGuiWindowFlags_AlwaysVerticalScrollbar);
	anchors_["toolbox"] = windowBox();

	if (searchFocus_) {
		ImGui::SetKeyboardFocusHere();
		ImGui::SetScrollY(0.f);
		searchFocus_ = false;
	}
	ImVec2 field = ImGui::GetCursorScreenPos();
	ImGui::SetNextItemWidth(-1.f);
	ImGui::PushStyleVar(ImGuiStyleVar_FramePadding, {30.f, 6.f});
	ImGui::PushStyleVar(ImGuiStyleVar_FrameBorderSize, 1.f);
	bool enter =
	    ImGui::InputTextWithHint("##search", "Search parts", &search_,
	                             ImGuiInputTextFlags_EnterReturnsTrue | ImGuiInputTextFlags_EscapeClearsAll);
	ImGui::PopStyleVar(2);
	ImGui::SetItemTooltip("Press S to search, Enter to place the first one");
	theme::drawIcon(ImGui::GetWindowDrawList(), theme::Icon::Search, {field.x + 8.f, field.y + 6.f},
	                theme::MUTED);

	// What the section holds is drawn down to a height that eases as it opens and closes
	auto section = [&](const std::string& title, ImU32 hue, bool forced, const auto& contents) {
		ImGui::PushID(title.c_str());
		bool open = toolboxSection(title, hue) || forced;
		float shown = theme::ease(ImGui::GetID("fold"), open ? 1.f : 0.f);
		if (shown > 0.f) {
			float* full = ImGui::GetStateStorage()->GetFloatRef(ImGui::GetID("height"), 0.f);
			ImVec2 start = ImGui::GetCursorScreenPos();
			ImVec2 window = ImGui::GetWindowPos();
			if (shown < 1.f) {
				ImGui::PushClipRect({window.x, start.y},
				                    {window.x + panels_.width(PanelSide::Left), start.y + *full * shown},
				                    true);
				ImGui::PushStyleVar(ImGuiStyleVar_Alpha, shown);
			}
			contents();
			*full = ImGui::GetCursorScreenPos().y - start.y;
			if (shown < 1.f) {
				ImGui::PopStyleVar();
				ImGui::PopClipRect();
				ImGui::SetCursorScreenPos({start.x, start.y + *full * shown});
				ImGui::Dummy({0.f, 0.f});
			}
		}
		ImGui::PopID();
	};

	bool found = false;
	for (logic::Category category :
	     {logic::Category::Gates, logic::Category::InputOutput, logic::Category::Wiring,
	      logic::Category::Plexers, logic::Category::FlipFlops, logic::Category::Memory,
	      logic::Category::Arithmetic}) {
		std::string title(logic::categoryName(category));
		std::vector<const logic::KindInfo*> kinds;
		for (const logic::KindInfo& kind : logic::allKinds()) {
			if (kind.category == category && (contains(kind.name, search_) || contains(title, search_))) {
				kinds.push_back(&kind);
			}
		}
		if (kinds.empty()) {
			continue;
		}
		if (enter && !found && !search_.empty()) {
			editor_.startPlacing(kinds[0]->kind);
		}
		found = true;
		section(title, categoryColor(category), !search_.empty(), [&] { partTiles(kinds); });
	}
	if (!found) {
		ImGui::TextDisabled("No part is called that");
	}

	// Custom chips: made from a selection, placed like any part, opened to edit their inside
	section("Chips", theme::CHIPS, false, [&] {
		ImGui::BeginDisabled(editor_.selection().empty());
		if (theme::button("New chip from selection...", {-1.f, 0.f})) {
			newChip();
		}
		ImGui::EndDisabled();
		if (ImGui::IsItemHovered(ImGuiHoveredFlags_AllowWhenDisabled)) {
			ImGui::SetTooltip("Select a circuit with its input and output pins: they become the pins of "
			                  "the chip, top to bottom");
		}
		const auto& chips = editor_.document().library.chips;
		if (chips.empty()) {
			ImGui::TextDisabled("No chips yet");
		}
		std::string open, remove;
		for (const auto& [name, chip] : chips) {
			bool placeable = editor_.canPlace(name);
			ImU32 tint = parseColor(chip.color, IM_COL32(52, 70, 104, 255));
			ImGui::PushStyleColor(ImGuiCol_Button, theme::vec(theme::mix(colors::CANVAS, tint, 0.6f)));
			ImGui::BeginDisabled(!placeable);
			if (theme::button(name.c_str(), {-1.f, 0.f})) {
				editor_.startPlacingChip(name);
			}
			ImGui::EndDisabled();
			ImGui::PopStyleColor();
			if (ImGui::IsItemHovered(ImGuiHoveredFlags_AllowWhenDisabled)) {
				std::string tip = chip.description.empty() ? name : chip.description;
				tip += placeable ? "\nRight click: open, delete"
				                 : "\nCannot go here: a chip cannot contain itself";
				ImGui::SetTooltip("%s", tip.c_str());
			}
			if (ImGui::BeginPopupContextItem(name.c_str())) {
				if (ImGui::MenuItem("Open chip")) {
					open = name;
				}
				int uses = logic::countInstances(editor_.document(), name);
				bool inUse =
				    uses > 0 || std::ranges::find(editor_.editPath(), name) != editor_.editPath().end();
				if (ImGui::MenuItem("Delete chip", nullptr, false, !inUse)) {
					remove = name;
				}
				if (inUse) {
					ImGui::SetItemTooltip("Only an unused chip can be deleted (used %d time%s)", uses,
					                      uses == 1 ? "" : "s");
				}
				ImGui::EndPopup();
			}
		}
		if (!open.empty()) {
			editor_.leaveTo(0); // the toolbox opens a chip from the main circuit
			editor_.enterChip(open);
		}
		if (!remove.empty()) {
			editor_.deleteChip(remove);
		}
	});
	ImGui::End();
}

void App::properties(float y, float height) {
	if (panels_.shown(PanelSide::Right) == 0.f) {
		anchors_.erase("properties");
		return;
	}
	place(panels_.canvasRight(), y, panels_.width(PanelSide::Right), height);
	ImGui::Begin("Properties", nullptr, PANEL_FLAGS);
	anchors_["properties"] = windowBox();
	if (lesson_) {
		// The lesson on top (most of the height), the properties under it
		ImGui::BeginChild("lesson", {0.f, std::floor(height * 0.64f)}, ImGuiChildFlags_None);
		LessonPanel::Action action = lesson_->draw(editor_.document(), *learn_);
		ImGui::EndChild();
		ImGui::Separator();
		if (action != LessonPanel::Action::None) {
			lessonAction(action);
		}
	}
	ImGui::TextDisabled("PROPERTIES");
	ImGui::Separator();
	editor_.propertiesPanel();

	const logic::Compiled& compiled = editor_.compiled();
	size_t errors = std::ranges::count_if(compiled.diagnostics, &logic::Diagnostic::error);
	size_t overlaps = editor_.overlaps().size();
	size_t conflicts = editor_.conflicts();
	if (errors > 0 || overlaps > 0 || conflicts > 0) {
		ImGui::Spacing();
		ImGui::Separator();
	}
	if (errors > 0) {
		ImGui::TextColored(theme::vec(theme::DANGER), "%zu problem%s in the circuit", errors,
		                   errors == 1 ? "" : "s");
		for (const logic::Diagnostic& d : compiled.diagnostics) {
			ImGui::BulletText("%s", d.message.c_str());
		}
	}
	if (overlaps > 0) {
		ImGui::PushStyleColor(ImGuiCol_Text, theme::vec(theme::WARNING));
		ImGui::TextWrapped("Wires of different signals lie on top of each other in %zu place%s (shown in "
		                   "orange). They look connected but are not; move one of them.",
		                   overlaps, overlaps == 1 ? "" : "s");
		ImGui::PopStyleColor();
	}
	if (conflicts > 0) {
		ImGui::PushStyleColor(ImGuiCol_Text, theme::vec(theme::DANGER));
		ImGui::TextWrapped("%zu shared wire%s driven to different values at once (shown in red): enable "
		                   "one tri-state output at a time.",
		                   conflicts, conflicts == 1 ? " is" : "s are");
		ImGui::PopStyleColor();
	}
	ImGui::End();
}

void App::statusBar() {
	auto size = sf::Vector2f(window_.getSize());
	place(0.f, size.y - STATUS_HEIGHT, size.x, STATUS_HEIGHT);
	ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, {12.f, 5.f});
	ImGui::Begin("Status", nullptr, PANEL_FLAGS | ImGuiWindowFlags_NoScrollbar);
	anchors_["status"] = windowBox();
	ImGui::PopStyleVar();
	float top = size.y - STATUS_HEIGHT;
	ImDrawList* list = ImGui::GetWindowDrawList();
	list->AddLine({0.f, top}, {size.x, top}, theme::LINE);
	float lit = theme::ease(ImGui::GetID("running"), editor_.running() ? 1.f : 0.f);
	list->AddCircleFilled({16.f, top + STATUS_HEIGHT / 2}, 7.f, withAlpha(theme::GOOD, 0.22f * lit));
	list->AddCircleFilled({16.f, top + STATUS_HEIGHT / 2}, 3.5f, theme::mix(theme::MUTED, theme::GOOD, lit));
	ImGui::SetCursorPosX(28.f);
	const logic::Netlist& netlist = editor_.compiled().netlist;
	ImGui::TextDisabled("%s  |  %zu parts, %zu nets  |  %zu events/s",
	                    editor_.running() ? "Running" : "Paused", netlist.prims.size(), netlist.nets.size(),
	                    editor_.eventsPerSecond());
	if (lesson_) {
		ImGui::SameLine();
		ImGui::TextColored(theme::vec(theme::GOOD), "  |  Lesson: %s, step %d of %zu",
		                   lesson_->lesson().title.c_str(), lesson_->step() + 1,
		                   lesson_->lesson().steps.size());
	}
	std::string hover = editor_.hoverText();
	if (!hover.empty()) {
		ImGui::SameLine();
		ImGui::Text("  |  %s", hover.c_str());
	}
	ImGui::End();
}

// ------------------------------------------------------------------------------------- Keys

bool App::appKey(const sf::Event::KeyPressed& key) {
	using Key = sf::Keyboard::Key;
	if (key.code == Key::F1) {
		learn_->open();
		return true;
	}
	if (!key.control) {
		if (key.alt || key.system) {
			return false;
		}
		switch (key.code) {
		case Key::T:
			panels_.toggle(PanelSide::Left);
			return true;
		case Key::P:
			panels_.toggle(PanelSide::Right);
			return true;
		case Key::S:
			focusSearch();
			return true;
		case Key::Slash:
			if (!key.shift) {
				return false;
			}
			shortcutsOpen_ = true; // ?
			return true;
		default:
			return false;
		}
	}
	switch (key.code) {
	case Key::N:
		newCircuit();
		return true;
	case Key::O:
		guarded([this] { showFileDialog(FileTask::Open); });
		return true;
	case Key::S:
		key.shift ? showFileDialog(FileTask::Save) : saveOrAsk();
		return true;
	case Key::Q:
		guarded([this] { window_.close(); });
		return true;
	case Key::T:
		openTruthTable();
		return true;
	case Key::K:
		openCommands();
		return true;
	default:
		return false;
	}
}

// -------------------------------------------------------------------------------------- Loop

int App::run(const Options& options) {
	if (!imguiReady_) {
		return 1;
	}
	if (!options.file.empty()) {
		std::string error;
		if (!editor_.open(options.file, error)) {
			if (!options.screenshot.empty()) {
				return 2;
			}
			message_ = error;
			messageOpen_ = true;
		}
	}
	if (options.screenshot.empty()) {
		std::filesystem::path settings = logic::settingsFolder();
		if (!settings.empty()) {
			panels_.useFile(settings / "layout.json");
			settingsFile_ = settings / "settings.json";
			settings_ = logic::loadSettingsFile(settingsFile_);
		}
	} else {
		theme::setAnimated(false); // everything where it ends up, whatever the frame rate
	}
	settings_.light = settings_.light || options.light;
	theme::setLight(settings_.light);
	theme::apply();
	bool fitPending = !options.file.empty();
	aboutOpen_ = options.about;
	if (options.learn) {
		learn_->open();
	}
	if (options.tour > 0) {
		tour_.start(options.tour - 1);
	} else if (options.screenshot.empty() && options.file.empty() && options.lesson.empty() &&
	           !options.learn && !learn_->progress().tourSeen) {
		startTour(); // the first start
	}
	if (!options.lesson.empty()) {
		if (learn_->course().find(options.lesson) == nullptr) {
			return 2;
		}
		startLesson(options.lesson, false);
		fitPending = true;
	}
	if (!options.select.empty() && !editor_.selectLabel(options.select) && !options.screenshot.empty()) {
		return 2;
	}
	if (options.show == "text") {
		editor_.editText();
	} else if (options.show == "shortcuts") {
		shortcutsOpen_ = true;
	}
	if (options.truthTable) {
		openTruthTable();
	}
	timing_.open = options.timing || !editor_.timingSignals().empty();
	timingSignals_ = editor_.timingSignals().size();
	if (options.collapse) {
		panels_.setOpen(PanelSide::Left, false);
		panels_.setOpen(PanelSide::Right, false);
	}
	timingShown_ = timing_.open ? 1.f : 0.f;
	if (!options.screenshot.empty()) {
		// A screenshot needs no mouse cursors; leaving them alone also keeps it working on displays
		// without cursor support (a bare Xvfb in a container)
		ImGui::GetIO().ConfigFlags |= ImGuiConfigFlags_NoMouseCursorChange;
	}
	sf::Clock clock;
	int frames = 0;
	while (window_.isOpen()) {
		while (const std::optional event = window_.pollEvent()) {
			ImGui::SFML::ProcessEvent(window_, *event);
			const ImGuiIO& io = ImGui::GetIO();
			if (event->is<sf::Event::Closed>()) {
				guarded([this] { window_.close(); });
			} else if (const auto* resized = event->getIf<sf::Event::Resized>()) {
				window_.setView(sf::View(sf::FloatRect({0.f, 0.f}, sf::Vector2f(resized->size))));
			} else if (const auto* key = event->getIf<sf::Event::KeyPressed>()) {
				if (!io.WantCaptureKeyboard && !appKey(*key)) {
					editor_.keyPressed(*key);
				}
			} else if (const auto* press = event->getIf<sf::Event::MouseButtonPressed>()) {
				if (!io.WantCaptureMouse) {
					ImVec2 at{static_cast<float>(press->position.x), static_cast<float>(press->position.y)};
					editor_.mousePressed(press->button, at,
					                     sf::Keyboard::isKeyPressed(sf::Keyboard::Key::LShift) ||
					                         sf::Keyboard::isKeyPressed(sf::Keyboard::Key::RShift));
					if (press->button == sf::Mouse::Button::Left) {
						sf::Vector2i distance = press->position - lastClickAt_;
						bool twice = lastClick_.restart().asSeconds() < 0.4f && std::abs(distance.x) <= 4 &&
						             std::abs(distance.y) <= 4;
						lastClickAt_ = twice ? sf::Vector2i{-100, -100} : press->position;
						if (twice) {
							editor_.doubleClicked(at);
						}
					}
				}
			} else if (const auto* release = event->getIf<sf::Event::MouseButtonReleased>()) {
				editor_.mouseReleased(release->button, {static_cast<float>(release->position.x),
				                                        static_cast<float>(release->position.y)});
			} else if (event->is<sf::Event::MouseLeft>()) {
				mouseInWindow_ = false;
			} else if (const auto* move = event->getIf<sf::Event::MouseMoved>()) {
				mouseInWindow_ = true;
				editor_.mouseMoved(
				    {static_cast<float>(move->position.x), static_cast<float>(move->position.y)});
			} else if (const auto* wheel = event->getIf<sf::Event::MouseWheelScrolled>()) {
				if (!io.WantCaptureMouse) {
					editor_.wheel(wheel->delta, {static_cast<float>(wheel->position.x),
					                             static_cast<float>(wheel->position.y)});
				}
			}
		}

		sf::Time elapsed = clock.restart();
		ImGui::SFML::Update(window_, elapsed);
		if (!picturePath_.empty()) {
			const std::filesystem::path path = std::exchange(picturePath_, {});
			if (!savePicture(path)) {
				showMessage("Could not save " + path.string());
			}
			continue;
		}
		if (options.show == "picture" && frames == 3) {
			return savePicture(options.screenshot) ? 0 : 1;
		}
		auto size = sf::Vector2f(window_.getSize());
		panels_.update(size.x, lesson_.has_value());
		timingShown_ = theme::approach(timingShown_, timing_.open ? 1.f : 0.f);
		menuBar();
		float top = menuHeight_;
		toolbar(top);
		float panelsTop = top + TOOLBAR_HEIGHT;
		float panelsHeight = size.y - panelsTop - STATUS_HEIGHT;
		toolbox(panelsTop, panelsHeight);
		properties(panelsTop, panelsHeight);
		statusBar();
		fileDialog();
		chipDialog();
		confirmDialog();
		messageDialog();
		aboutDialog();
		commandList_.draw();
		drawShortcuts(shortcutsOpen_);
		if (truthTable_.draw()) {
			openTruthTable();
		}
		if (std::string lesson = learn_->draw(logoReady_ ? &logo_ : nullptr); !lesson.empty()) {
			startLesson(lesson);
		}

		// A new signal in the timing diagram shows the panel
		if (editor_.timingSignals().size() > timingSignals_) {
			timing_.open = true;
		}
		timingSignals_ = editor_.timingSignals().size();
		float timingHeight = std::floor(TimingPanel::HEIGHT * timingShown_);
		float canvasBottom = size.y - STATUS_HEIGHT - timingHeight;
		if (timingHeight > 1.f) {
			timing_.draw(editor_, {panels_.canvasLeft(), canvasBottom},
			             {panels_.canvasRight() - panels_.canvasLeft(), timingHeight}, PANEL_FLAGS);
		}
		panels_.drawEdge(PanelSide::Left, panelsTop, panelsHeight);
		panels_.drawEdge(PanelSide::Right, panelsTop, panelsHeight);
		contextMenu();
		corner({panels_.canvasRight(), canvasBottom});
		editor_.textField();
		editor_.setCanvas({panels_.canvasLeft(), panelsTop}, {panels_.canvasRight(), canvasBottom});
		anchors_["canvas"] = Box{{panels_.canvasLeft(), panelsTop}, {panels_.canvasRight(), canvasBottom}};
		tour_.update(tourState());
		if (tour_.draw(anchors_) == Tour::Result::OpenCourse) {
			learn_->open();
		}
		if (lesson_) {
			lesson_->update(editor_.document(), editor_.revision(), *learn_);
		}
		breadcrumbs({panels_.canvasLeft() + 10.f, panelsTop + 8.f});
		if (fitPending && frames >= 1) {
			editor_.fitView();
			fitPending = false;
			if (!options.screenshot.empty() && options.ticks > 0) {
				editor_.setRunning(false);
				editor_.runTicks(options.ticks);
			}
		}
		if (frames == 1 && options.show == "part" && editor_.hasSelection()) {
			editor_.goTo(*editor_.selection().begin());
		} else if (frames == 1 && options.show == "commands") {
			openCommands("and"); // now: the windows that appear in the first frame would close it
		}
		if (options.screenshot.empty()) {
			editor_.update(elapsed.asSeconds());
		}
		if (options.mouse) {
			editor_.mouseMoved(*options.mouse);
			editor_.setMouseOver(true);
			if (options.show == "menu" && frames == 1) {
				editor_.rightClicked(*options.mouse);
			}
		} else {
			editor_.setMouseOver(options.screenshot.empty() && mouseInWindow_ &&
			                     !ImGui::GetIO().WantCaptureMouse);
		}
		editor_.draw(ImGui::GetBackgroundDrawList());
		updateTitle();

		clearWindow();
		ImGui::SFML::Render(window_);
		if (!options.screenshot.empty() && ++frames == 4) {
			return capture(options.screenshot) ? 0 : 1;
		}
		if (options.screenshot.empty()) {
			frames++;
		}
		window_.display();
	}
	return 0;
}

} // namespace gui
