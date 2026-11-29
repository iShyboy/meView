<p align="center">
  <img src="app/assets/logo.png" tag="meView Logo">
</p>

# What's meView?
meView is **me**dia **view**er that provides a seamless viewing experience for both images **and** videos. It also supports viewing those files from zip archives without unzipping them.

# Downloads
You can find the latest installers and zip under [Releases](https://github.com/RoyalBingBong/meView/releases) 

# What makes meView special?
Viewers like IrfanView or Honeyview are nice and fast for viewing images and even allow viewing those images when they are in an zip-archives. However, they lack support for video formats like .webm and .mp4! Those video formats are often used to replace animated gifs and in general to share short video clips, often times without any audio.

meView was made to bring you seamless viewing of images and videos. Want to browse your locally saved collection of [HighQualityGifs](https://reddit.com/r/HighQualityGifs) and [AdviceAnimals](https://www.reddit.com/r/AdviceAnimals/) in one application? meView can do!

MeView is build on the [Electron](http://electron.atom.io/) framework and thus should support all image and video formats that you encounter when browsing the web.

# Features
* Viewing of images and videos
* Many supported filetypes. If Chrome can display it, so can meView (probably)
* Comic book archives and normal archives: .cbz/.zip, .cbr/.rar (RAR4 and RAR5), .cb7/.7z, .cbt/.tar
  * Folders inside archives are kept; big archives (several GB) open quickly
  * Pages and videos you viewed stay in a memory cache (2 GB by default, see `Settings > Archives`), so going back is instant
  * RAR, 7Z and TAR files are read with the bundled [7-Zip](https://www.7-zip.org/)
* Thumbnail panel (toggle it with the button in the title bar or <kbd>T</kbd>), with collapsible folder sections or a tree view
* Fit to window, zoom with <kbd>Ctrl</kbd> + <kbd>Num +</kbd> / <kbd>Num -</kbd> or <kbd>Ctrl</kbd> + mouse wheel (zooming never changes the interface size)
* Honeyview-style shortcuts (<kbd>A</kbd>/<kbd>D</kbd> previous/next, <kbd>W</kbd>/<kbd>S</kbd> scroll, <kbd>Ctrl</kbd> + <kbd>A</kbd>/<kbd>D</kbd> previous/next archive or folder, ...); every shortcut can be changed in `Settings > Keyboard`
* System, Light or Dark theme, using the system accent color
* Recursive opening of a directory (_Warning_: can take a while to load a direcoty if it has a lot of files, zip files are ignored)
* Video: play, pause, fast forward, rewind, autoplay, mute
* Slideshow
* Commandline arguments (see `meView --help` or `meView -h` to get a list of available options)
* *Windows only*: Context menu entry for your Windows Explorer to easily open a folder in meView. Go to `☰ > Settings > Context Menu` to install it.




# Credits
* Following icon from [icons8](https://icons8.com) were used in meView:

   [![Winrar](app/assets/WinRAR-48.png)](https://icons8.com/web-app/13447/winrar)
   [![Winrar](app/assets/Folder-48.png)](https://icons8.com/web-app/12160/folder)
   [![Winrar](app/assets/Open%20Folder-48.png)](https://icons8.com/web-app/12775/open-folder)
* [7-Zip](https://www.7-zip.org/) by Igor Pavlov (GNU LGPL, with the unRAR license restriction for RAR decoding), bundled to read RAR, 7Z and TAR archives
* Ben from [Gladstone Digital](https://gladstone.digital/) for feature suggestions

___

# Developers
Take a look at the [wiki/Developers](https://github.com/RoyalBingBong/meView/wiki/Developers).
