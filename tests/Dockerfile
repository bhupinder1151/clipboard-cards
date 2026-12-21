# Ubuntu 24.04 ships GNOME Shell 46. Override with UBUNTU=... ./tests/run.sh
ARG UBUNTU=24.04
FROM ubuntu:${UBUNTU}

ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
RUN apt-get update && apt-get install -y --no-install-recommends \
        gnome-shell gnome-shell-common gjs dbus dbus-x11 dbus-daemon \
        gir1.2-soup-3.0 gir1.2-gtk-4.0 gir1.2-adw-1 \
        libglib2.0-bin gettext make qrencode zbar-tools \
        xclip python3-pyqt5 xwayland hostname python3 python3-gi \
        adwaita-icon-theme fonts-dejavu-core librsvg2-common libgl1-mesa-dri \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix

# Run as a normal user, as a desktop session would.
RUN useradd -m -u 1234 tester
USER tester
WORKDIR /home/tester
