// The part of SDL 2 that IVAN names, for a build that has no SDL. port/platform.cpp
// implements these functions on top of port/host.hpp. Written for this port;
// the names and the values of the key codes are SDL's, the rest only has to
// agree with platform.cpp.
#ifndef RA_IVAN_SDL_H
#define RA_IVAN_SDL_H

#include "SDL_stdinc.h"
#include "SDL_version.h"

#define SDL_LIL_ENDIAN 1234
#define SDL_BIG_ENDIAN 4321
#if defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_BIG_ENDIAN__
#define SDL_BYTEORDER SDL_BIG_ENDIAN
#else
#define SDL_BYTEORDER SDL_LIL_ENDIAN
#endif

enum SDL_bool { SDL_FALSE = 0, SDL_TRUE = 1 };

enum
{
  SDL_INIT_TIMER = 0x1,
  SDL_INIT_VIDEO = 0x20,
  SDL_INIT_GAMECONTROLLER = 0x2000,
  SDL_INIT_NOPARACHUTE = 0x100000
};

enum { SDL_DISABLE = 0, SDL_ENABLE = 1 };

enum SDL_WindowFlags
{
  SDL_WINDOW_HIDDEN = 0x8,
  SDL_WINDOW_INPUT_FOCUS = 0x200,
  SDL_WINDOW_MOUSE_FOCUS = 0x400,
  SDL_WINDOW_FULLSCREEN_DESKTOP = 0x1001,
  SDL_WINDOW_ALLOW_HIGHDPI = 0x2000
};

#define SDL_WINDOWPOS_UNDEFINED 0
#define SDL_SWSURFACE 0

#define SDL_HINT_RENDER_DRIVER "SDL_RENDER_DRIVER"
#define SDL_HINT_RENDER_SCALE_QUALITY "SDL_RENDER_SCALE_QUALITY"

enum SDL_PixelFormatEnum { SDL_PIXELFORMAT_RGB565 = 1, SDL_PIXELFORMAT_RGBA8888 = 2 };
enum { SDL_TEXTUREACCESS_STREAMING = 1 };

struct SDL_Rect { int x, y, w, h; };
struct SDL_Window;
struct SDL_Renderer;
struct SDL_Texture;
struct SDL_GameController;
struct SDL_Joystick;
typedef Sint32 SDL_JoystickID;

struct SDL_PixelFormat { Uint32 format; Uint8 BitsPerPixel, BytesPerPixel; };
struct SDL_Surface
{
  SDL_PixelFormat* format;
  int w, h, pitch;
  void* pixels;
};

typedef Sint32 SDL_Keycode;

enum { SDL_SCANCODE_ESCAPE = 41, SDL_NUM_SCANCODES = 512 };

#define RA_SCANCODE_KEY(code) ((code) | (1 << 30))

enum
{
  SDLK_RETURN = '\r', SDLK_BACKQUOTE = '`', SDLK_e = 'e', SDLK_DELETE = '\177',
  SDLK_F1 = RA_SCANCODE_KEY(58), SDLK_F2, SDLK_F3, SDLK_F4, SDLK_F5, SDLK_F6,
  SDLK_F7, SDLK_F8, SDLK_F9, SDLK_F10, SDLK_F11, SDLK_F12,
  SDLK_PRINTSCREEN = RA_SCANCODE_KEY(70),
  SDLK_INSERT = RA_SCANCODE_KEY(73), SDLK_HOME, SDLK_PAGEUP,
  SDLK_END = RA_SCANCODE_KEY(77), SDLK_PAGEDOWN, SDLK_RIGHT, SDLK_LEFT, SDLK_DOWN, SDLK_UP,
  SDLK_KP_ENTER = RA_SCANCODE_KEY(88),
  SDLK_KP_1, SDLK_KP_2, SDLK_KP_3, SDLK_KP_4, SDLK_KP_5, SDLK_KP_6, SDLK_KP_7,
  SDLK_KP_8, SDLK_KP_9, SDLK_KP_0, SDLK_KP_PERIOD,
  SDLK_F13 = RA_SCANCODE_KEY(104), SDLK_F14, SDLK_F15, SDLK_F16, SDLK_F17,
  SDLK_F18, SDLK_F19, SDLK_F20, SDLK_F21, SDLK_F22, SDLK_F23, SDLK_F24,
  SDLK_SYSREQ = RA_SCANCODE_KEY(154)
};

enum { KMOD_SHIFT = 0x3, KMOD_CTRL = 0xC0, KMOD_ALT = 0x300 };

enum SDL_EventType
{
  SDL_QUIT = 0x100,
  SDL_WINDOWEVENT = 0x200,
  SDL_KEYDOWN = 0x300, SDL_KEYUP = 0x301, SDL_TEXTINPUT = 0x303,
  SDL_MOUSEMOTION = 0x400, SDL_MOUSEBUTTONUP = 0x402, SDL_MOUSEWHEEL = 0x403,
  SDL_CONTROLLERAXISMOTION = 0x650, SDL_CONTROLLERBUTTONDOWN = 0x651,
  SDL_CONTROLLERDEVICEADDED = 0x653, SDL_CONTROLLERDEVICEREMOVED = 0x654
};

enum { SDL_WINDOWEVENT_SHOWN = 1, SDL_WINDOWEVENT_RESIZED = 5, SDL_WINDOWEVENT_RESTORED = 9 };

enum
{
  SDL_CONTROLLER_AXIS_LEFTX, SDL_CONTROLLER_AXIS_LEFTY,
  SDL_CONTROLLER_AXIS_RIGHTX, SDL_CONTROLLER_AXIS_RIGHTY
};
enum
{
  SDL_CONTROLLER_BUTTON_A, SDL_CONTROLLER_BUTTON_B, SDL_CONTROLLER_BUTTON_X,
  SDL_CONTROLLER_BUTTON_Y, SDL_CONTROLLER_BUTTON_DPAD_UP = 11,
  SDL_CONTROLLER_BUTTON_DPAD_DOWN, SDL_CONTROLLER_BUTTON_DPAD_LEFT,
  SDL_CONTROLLER_BUTTON_DPAD_RIGHT
};

struct SDL_Keysym { SDL_Keycode sym; Uint16 mod; };
struct SDL_KeyboardEvent { Uint32 type; SDL_Keysym keysym; };
struct SDL_TextInputEvent { Uint32 type; char text[32]; };
struct SDL_WindowEvent { Uint32 type; Uint8 event; };
struct SDL_MouseButtonEvent { Uint32 type; Uint8 button, clicks; Sint32 x, y; };
struct SDL_MouseMotionEvent { Uint32 type; Sint32 x, y; };
struct SDL_MouseWheelEvent { Uint32 type; Sint32 x, y, mouseX, mouseY; };
struct SDL_ControllerButtonEvent { Uint32 type; Uint8 button; };
struct SDL_ControllerDeviceEvent { Uint32 type; Sint32 which; };
union SDL_Event
{
  Uint32 type;
  SDL_KeyboardEvent key;
  SDL_TextInputEvent text;
  SDL_WindowEvent window;
  SDL_MouseButtonEvent button;
  SDL_MouseMotionEvent motion;
  SDL_MouseWheelEvent wheel;
  SDL_ControllerButtonEvent cbutton;
  SDL_ControllerDeviceEvent cdevice;
};

int SDL_Init(Uint32);
int SDL_InitSubSystem(Uint32);
void SDL_Quit();
const char* SDL_GetError();
SDL_bool SDL_SetHint(const char*, const char*);

SDL_Window* SDL_CreateWindow(const char*, int, int, int, int, Uint32);
void SDL_DestroyWindow(SDL_Window*);
void SDL_ShowWindow(SDL_Window*);
Uint32 SDL_GetWindowFlags(SDL_Window*);
int SDL_SetWindowFullscreen(SDL_Window*, Uint32);
void SDL_GetWindowPosition(SDL_Window*, int*, int*);
void SDL_SetWindowPosition(SDL_Window*, int, int);
void SDL_GetWindowSize(SDL_Window*, int*, int*);
void SDL_SetWindowSize(SDL_Window*, int, int);
void SDL_SetWindowIcon(SDL_Window*, SDL_Surface*);
int SDL_ShowCursor(int);

SDL_Renderer* SDL_CreateRenderer(SDL_Window*, int, Uint32);
void SDL_DestroyRenderer(SDL_Renderer*);
int SDL_RenderSetLogicalSize(SDL_Renderer*, int, int);
int SDL_RenderSetScale(SDL_Renderer*, float, float);
int SDL_RenderClear(SDL_Renderer*);
int SDL_RenderCopy(SDL_Renderer*, SDL_Texture*, const SDL_Rect*, const SDL_Rect*);
void SDL_RenderPresent(SDL_Renderer*);
SDL_Texture* SDL_CreateTexture(SDL_Renderer*, Uint32, int, int, int);
void SDL_DestroyTexture(SDL_Texture*);
int SDL_LockTexture(SDL_Texture*, const SDL_Rect*, void**, int*);
void SDL_UnlockTexture(SDL_Texture*);
int SDL_UpdateTexture(SDL_Texture*, const SDL_Rect*, const void*, int);

SDL_Surface* SDL_LoadBMP(const char*);
void SDL_FreeSurface(SDL_Surface*);
int SDL_SetColorKey(SDL_Surface*, int, Uint32);
Uint32 SDL_MapRGB(const SDL_PixelFormat*, Uint8, Uint8, Uint8);
Uint32 SDL_MapRGBA(const SDL_PixelFormat*, Uint8, Uint8, Uint8, Uint8);
void SDL_GetRGBA(Uint32, const SDL_PixelFormat*, Uint8*, Uint8*, Uint8*, Uint8*);
SDL_PixelFormat* SDL_AllocFormat(Uint32);

int SDL_PollEvent(SDL_Event*);
int SDL_WaitEvent(SDL_Event*);
void SDL_Delay(Uint32);
Uint32 SDL_GetTicks();
Uint32 SDL_GetMouseState(int*, int*);
const Uint8* SDL_GetKeyboardState(int*);

SDL_GameController* SDL_GameControllerOpen(int);
void SDL_GameControllerClose(SDL_GameController*);
SDL_Joystick* SDL_GameControllerGetJoystick(SDL_GameController*);
SDL_JoystickID SDL_JoystickInstanceID(SDL_Joystick*);
Sint16 SDL_GameControllerGetAxis(SDL_GameController*, int);

#endif
