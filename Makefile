MODULES = *.js ui/*.js lib/*.js locale/*/LC_MESSAGES/*.mo metadata.json stylesheet.css LICENSE schemas/*.xml
INSTALLPATH = $(HOME)/.local/share/gnome-shell/extensions/clipboard-cards@bhupinder1151.github.io

all: compile-locales compile-settings

compile-settings:
	glib-compile-schemas --strict --targetdir=schemas/ schemas

compile-locales:
	$(foreach file, $(wildcard locale/*/LC_MESSAGES/*.po), \
		msgfmt $(file) -o $(subst .po,.mo,$(file));)

update-po-files:
	xgettext -L JavaScript --from-code=UTF-8 -k_ -o clipboard-cards.pot *.js ui/*.js lib/*.js
	$(foreach file, $(wildcard locale/*/LC_MESSAGES/*.po), \
		msgmerge --no-fuzzy-matching $(file) clipboard-cards.pot -o $(file);)

# Never deletes a folder that this source is in, or that a link leads to.
install: all
	@if [ . -ef "$(INSTALLPATH)" ]; then \
		echo "$(INSTALLPATH) is this folder, so there is nothing to copy."; \
	elif [ -L "$(INSTALLPATH)" ]; then \
		echo "$(INSTALLPATH) is a link to another folder. Remove the link first." >&2; \
		exit 1; \
	else \
		rm -rf "$(INSTALLPATH)" && \
		mkdir -p "$(INSTALLPATH)" && \
		cp -r *.js metadata.json stylesheet.css LICENSE schemas ui lib locale "$(INSTALLPATH)/" && \
		echo "Installed in $(INSTALLPATH)"; \
	fi

# Copies the settings of Clipboard Indicator (Plus). Run it once, after "make install".
migrate-settings:
	./tools/migrate-settings.sh

nested-session:
	dbus-run-session -- env MUTTER_DEBUG_NUM_DUMMY_MONITORS=1 \
		MUTTER_DEBUG_DUMMY_MODE_SPECS=2048x1536 \
		MUTTER_DEBUG_DUMMY_MONITOR_SCALES=2 gnome-shell --nested --wayland

bundle: all
	zip -FSr bundle.zip $(MODULES)

test:
	./tests/run.sh
