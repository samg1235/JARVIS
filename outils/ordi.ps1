# Jarvis contrôle l'ordi : le son, la musique de Spotify ou d'un autre lecteur, et les fenêtres.
# Appelé par server.js : powershell -File ordi.ps1 <action> [valeur]. Répond une seule ligne JSON.
#   volume [""|30|+10|-10]   muet [oui|non]   musique [pause|lecture|suivante|precedente|aleatoire|ordre|quoi]
#   fermer [mot cherché, vide = la fenêtre au premier plan]   applis (les programmes du menu Démarrer)
param([string]$Action = '', [string]$Valeur = '')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

function Repondre($objet) { $objet | ConvertTo-Json -Compress -Depth 4 }

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Le volume général de Windows (Core Audio), le même que le curseur de la barre des tâches
[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int f1(); int f2(); int f3(); int f4();
  int SetMasterVolumeLevelScalar(float niveau, Guid contexte);
  int f5();
  int GetMasterVolumeLevelScalar(out float niveau);
  int f6(); int f7(); int f8(); int f9();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool muet, Guid contexte);
  int GetMute(out bool muet);
}
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int contexte, IntPtr parametres, out IAudioEndpointVolume volume); }
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f1(); int GetDefaultAudioEndpoint(int flux, int role, out IMMDevice appareil); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator { }

public static class Son {
  static IAudioEndpointVolume Haut() {
    var e = (IMMDeviceEnumerator)new MMDeviceEnumerator();
    IMMDevice d; Marshal.ThrowExceptionForHR(e.GetDefaultAudioEndpoint(0, 1, out d)); // haut-parleurs, multimédia
    var id = typeof(IAudioEndpointVolume).GUID;
    IAudioEndpointVolume v; Marshal.ThrowExceptionForHR(d.Activate(ref id, 23, IntPtr.Zero, out v));
    return v;
  }
  public static int Volume() { float n; Marshal.ThrowExceptionForHR(Haut().GetMasterVolumeLevelScalar(out n)); return (int)Math.Round(n * 100); }
  public static void Volume(int pct) { Marshal.ThrowExceptionForHR(Haut().SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, pct)) / 100f, Guid.Empty)); }
  public static bool Muet() { bool m; Marshal.ThrowExceptionForHR(Haut().GetMute(out m)); return m; }
  public static void Muet(bool m) { Marshal.ThrowExceptionForHR(Haut().SetMute(m, Guid.Empty)); }
}

public class Fenetre { public IntPtr H; public string Titre; public string Processus; public string Classe; }

public static class Fenetres {
  delegate bool Rappel(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Rappel r, IntPtr p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint quoi);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attribut, out int valeur, int taille);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint drapeaux, UIntPtr extra);

  // Le bureau, la barre des tâches, le menu Démarrer : jamais fermés (WM_CLOSE au bureau ouvre « Arrêter Windows »)
  static readonly string[] ClassesInterdites = { "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Windows.UI.Core.CoreWindow" };
  static readonly string[] Navigateurs = { "msedge", "chrome", "firefox", "brave", "opera", "vivaldi" };

  public static string Simple(string t) {
    var d = (t ?? "").ToLowerInvariant().Normalize(NormalizationForm.FormD);
    var s = new StringBuilder();
    foreach (var c in d) if (char.IsLetterOrDigit(c) && CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark) s.Append(c);
    return s.ToString();
  }

  static Fenetre Decrire(IntPtr h) {
    var t = new StringBuilder(512); GetWindowText(h, t, 512);
    var c = new StringBuilder(256); GetClassName(h, c, 256);
    uint pid; GetWindowThreadProcessId(h, out pid);
    string p = "";
    try { p = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch (ArgumentException) { }
    return new Fenetre { H = h, Titre = t.ToString(), Processus = p, Classe = c.ToString() };
  }

  // Les vraies fenêtres qu'on voit, de celle du dessus à celle du fond
  public static List<Fenetre> Visibles() {
    var l = new List<Fenetre>();
    EnumWindows((h, p) => {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;          // cachée ou fenêtre secondaire
      if ((GetWindowLong(h, -20) & 0x80) != 0) return true;                               // petite fenêtre d'outil
      int cache; if (DwmGetWindowAttribute(h, 14, out cache, 4) == 0 && cache != 0) return true; // appli en veille, invisible
      var f = Decrire(h);
      if (f.Titre.Length > 0 && Array.IndexOf(ClassesInterdites, f.Classe) < 0) l.Add(f);
      return true;
    }, IntPtr.Zero);
    return l;
  }

  public static bool EstJarvis(Fenetre f) { return f.Titre == "Jarvis" || f.Titre.StartsWith("Jarvis "); }

  public static Fenetre PremierPlan() {
    var h = GetForegroundWindow();
    if (h == IntPtr.Zero) return null;
    var f = Decrire(h);
    return Array.IndexOf(ClassesInterdites, f.Classe) < 0 && f.Titre.Length > 0 ? f : null;
  }

  public static Fenetre Chercher(string mot) {
    var m = Simple(mot);
    if (m.Length == 0) return null;
    foreach (var f in Visibles()) {
      if (EstJarvis(f)) continue;
      if (Simple(f.Titre).Contains(m) || (f.Processus.Length > 2 && (f.Processus.Contains(m) || m.Contains(f.Processus)))) return f;
    }
    return null;
  }

  // Un navigateur : on ferme seulement l'onglet affiché (Ctrl+W), jamais toute la fenêtre avec ses autres onglets.
  // Le Ctrl+W part seulement si la bonne fenêtre est vraiment au premier plan.
  public static string Fermer(Fenetre f) {
    if (Array.IndexOf(Navigateurs, f.Processus) < 0) {
      PostMessage(f.H, 0x0010, IntPtr.Zero, IntPtr.Zero); // WM_CLOSE : comme cliquer sur le X
      return "fenetre";
    }
    if (IsIconic(f.H)) ShowWindow(f.H, 9);
    // Windows laisse passer au premier plan seulement le programme qui a envoyé la dernière touche : on tape Alt
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(f.H);
    for (int i = 0; i < 20 && GetForegroundWindow() != f.H; i++) Thread.Sleep(50);
    if (GetForegroundWindow() != f.H) return "pas-au-premier-plan";
    Thread.Sleep(80);
    keybd_event(0x11, 0, 0, UIntPtr.Zero); keybd_event(0x57, 0, 0, UIntPtr.Zero);
    keybd_event(0x57, 0, 2, UIntPtr.Zero); keybd_event(0x11, 0, 2, UIntPtr.Zero);
    return "onglet";
  }
}
'@

# Spotify, YouTube dans le navigateur, etc. : les commandes de lecture de Windows (on sait ce qui joue vraiment)
function Session-Musique {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $script:asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() |
    Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } |
    Select-Object -First 1
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $gestion = Attendre ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
  return $gestion
}
function Attendre($operation, [type]$type) {
  $tache = $script:asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  $null = $tache.Wait(3000)
  return $tache.Result
}

try {
  switch ($Action) {
    'volume' {
      if ($Valeur -match '^([+-]?)(\d{1,3})$') {
        $n = [int]$Matches[2]
        $cible = if ($Matches[1] -eq '+') { [Son]::Volume() + $n } elseif ($Matches[1] -eq '-') { [Son]::Volume() - $n } else { $n }
        [Son]::Volume([Math]::Max(0, [Math]::Min(100, $cible)))
        if ($Matches[1] -ne '-' -and [Son]::Muet()) { [Son]::Muet($false) } # « monte le son » quand c'est coupé : on le remet
      }
      Repondre @{ ok = $true; volume = [Son]::Volume(); muet = [Son]::Muet() }
    }
    'muet' {
      [Son]::Muet($Valeur -ne 'non')
      Repondre @{ ok = $true; volume = [Son]::Volume(); muet = [Son]::Muet() }
    }
    'musique' {
      $gestion = Session-Musique
      $sessions = @($gestion.GetSessions())
      $joue = @($sessions | Where-Object { $_.GetPlaybackInfo().PlaybackStatus -eq 'Playing' })
      $enPause = @($sessions | Where-Object { $_.GetPlaybackInfo().PlaybackStatus -eq 'Paused' })
      $courante = $gestion.GetCurrentSession()
      $fait = $false
      if ($Valeur -eq 'pause') {
        foreach ($s in $joue) { $null = Attendre ($s.TryPauseAsync()) ([bool]); $fait = $true }
      } elseif ($Valeur -eq 'lecture') {
        $s = if ($courante -and $courante.GetPlaybackInfo().PlaybackStatus -eq 'Paused') { $courante } else { $enPause | Select-Object -First 1 }
        if ($s) { $fait = Attendre ($s.TryPlayAsync()) ([bool]) }
      } elseif ($Valeur -eq 'suivante' -or $Valeur -eq 'precedente') {
        $s = if ($joue.Count) { $joue[0] } else { $courante }
        if ($s) { $fait = if ($Valeur -eq 'suivante') { Attendre ($s.TrySkipNextAsync()) ([bool]) } else { Attendre ($s.TrySkipPreviousAsync()) ([bool]) } }
      } elseif ($Valeur -eq 'aleatoire' -or $Valeur -eq 'ordre') {
        $s = if ($joue.Count) { $joue[0] } else { $courante }
        if ($s) { $fait = Attendre ($s.TryChangeShuffleActiveAsync($Valeur -eq 'aleatoire')) ([bool]) }
      } elseif ($Valeur -eq 'quoi') {
        # Ce qui joue (ou ce qui est en pause) : titre et artiste, comme Spotify les donne à Windows
        $s = if ($joue.Count) { $joue[0] } else { $courante }
        if (-not $s) { Repondre @{ ok = $true; titre = ''; lecteurs = $sessions.Count }; break }
        # Un lecteur qui vient de démarrer refuse parfois de les donner : on réessaie un peu plus tard
        $infos = $null
        for ($essai = 1; -not $infos; $essai++) {
          try { $infos = Attendre ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) }
          catch { if ($essai -ge 3) { throw }; Start-Sleep -Milliseconds 400 }
        }
        Repondre @{ ok = $true; titre = [string]$infos.Title; artiste = [string]$infos.Artist; appli = $s.SourceAppUserModelId
          joue = ($s.GetPlaybackInfo().PlaybackStatus -eq 'Playing'); lecteurs = $sessions.Count }
        break
      }
      Repondre @{ ok = $true; fait = [bool]$fait; lecteurs = $sessions.Count }
    }
    'fermer' {
      $f = if ($Valeur) { [Fenetres]::Chercher($Valeur) } else { [Fenetres]::PremierPlan() }
      if (-not $f) { Repondre @{ ok = $false; erreur = 'introuvable' } }
      elseif ([Fenetres]::EstJarvis($f)) { Repondre @{ ok = $false; erreur = 'jarvis' } }
      else {
        $comment = [Fenetres]::Fermer($f)
        Repondre @{ ok = ($comment -ne 'pas-au-premier-plan'); comment = $comment; titre = $f.Titre; processus = $f.Processus }
      }
    }
    'applis' {
      Repondre @{ ok = $true; applis = @(Get-StartApps | Where-Object { $_.Name -notmatch 'sinstall|uninstall' } | ForEach-Object { @{ nom = $_.Name; id = $_.AppID } }) }
    }
    default { Repondre @{ ok = $false; erreur = "action inconnue : $Action" } }
  }
} catch {
  Repondre @{ ok = $false; erreur = $_.Exception.Message }
}
