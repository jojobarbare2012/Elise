// Entrées unifiées : manette (prioritaire) et clavier/souris en secours.
// Disposition manette « standard » (Xbox / PlayStation) :
//   RT/R2 maintenu : se balancer (en l'air) · sprint parkour (au sol) · course sur les murs
//   A/✕ : sauter · lâcher le fil avec élan
//   X/□ : propulsion avant (web-zip)
//   LT/L2 : filer vers le point de perche visé
//   B/○ maintenu : plongeon
//   Y/△ : ouvrir / fermer les ailes (planeur)
//   R3 : recentrer la caméra · Vue/Share : aide · Croix haut : réapparaître
//   Croix gauche / droite : changer de tenue (le temps de choisir le costume)

export type Action =
  | 'saut'
  | 'propulsion'
  | 'perche'
  | 'planeur'
  | 'recentrer'
  | 'aide'
  | 'reapparaitre'
  | 'pause'
  | 'tenuePrecedente'
  | 'tenueSuivante';

const ZONE_MORTE = 0.17;

function zoneMorte(x: number, y: number): [number, number] {
  const n = Math.hypot(x, y);
  if (n < ZONE_MORTE) return [0, 0];
  const k = Math.min(1, (n - ZONE_MORTE) / (1 - ZONE_MORTE)) / n;
  return [x * k, y * k];
}

export class Entrees {
  // Valeurs continues
  stickX = 0; // gauche/droite (droite = +)
  stickY = 0; // avant = +
  cameraX = 0; // stick droit
  cameraY = 0;
  sourisX = 0; // déplacement cumulé depuis la dernière lecture
  sourisY = 0;
  balancer = false;
  plongeon = false;

  mode: 'manette' | 'clavier' = 'clavier';
  manetteConnectee = false;
  nomManette = '';

  private readonly appuis = new Set<Action>();
  private readonly touches = new Set<string>();
  private boutonsPrecedents: boolean[] = [];
  private gachetteGauchePrecedente = false;
  private clicGauche = false;
  private indexManette = -1;
  private choixTenue: number | null = null;
  pointeurVerrouille = false;

  constructor(private readonly cible: HTMLElement) {
    window.addEventListener('keydown', (e) => this.toucheBas(e));
    window.addEventListener('keyup', (e) => this.touches.delete(e.code));
    window.addEventListener('blur', () => this.touches.clear());
    cible.addEventListener('mousedown', (e) => {
      this.mode = 'clavier';
      if (e.button === 0) this.clicGauche = true;
      if (e.button === 2) this.appuis.add('perche');
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.clicGauche = false;
    });
    cible.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousemove', (e) => {
      if (!this.pointeurVerrouille) return;
      this.sourisX += e.movementX;
      this.sourisY += e.movementY;
    });
    document.addEventListener('pointerlockchange', () => {
      this.pointeurVerrouille = document.pointerLockElement === cible;
    });
    window.addEventListener('gamepadconnected', (e) => {
      this.indexManette = e.gamepad.index;
      this.manetteConnectee = true;
      this.nomManette = e.gamepad.id;
      this.mode = 'manette';
    });
    window.addEventListener('gamepaddisconnected', (e) => {
      if (e.gamepad.index === this.indexManette) {
        this.indexManette = -1;
        this.manetteConnectee = false;
      }
    });
  }

  verrouillerPointeur() {
    try {
      const r = this.cible.requestPointerLock() as unknown;
      if (r instanceof Promise) r.catch(() => {});
    } catch {
      /* refusé : on joue sans */
    }
  }

  private toucheBas(e: KeyboardEvent) {
    if (e.repeat) return;
    this.mode = 'clavier';
    this.touches.add(e.code);
    const action: Partial<Record<string, Action>> = {
      Space: 'saut',
      KeyE: 'propulsion',
      KeyR: 'perche',
      KeyF: 'planeur',
      KeyH: 'aide',
      KeyT: 'reapparaitre',
      Escape: 'pause',
      KeyV: 'recentrer',
    };
    // Chiffres 1 à 9 (rangée du haut ou pavé numérique) : choisir une tenue.
    const chiffre = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
    if (chiffre) this.choixTenue = Number(chiffre[1]) - 1;
    const a = action[e.code];
    if (a) {
      this.appuis.add(a);
      if (e.code === 'Space') e.preventDefault();
    }
  }

  /** Lecture de la manette et du clavier, une fois par image. */
  mettreAJour() {
    const manettes = navigator.getGamepads ? navigator.getGamepads() : [];
    let m: Gamepad | null = null;
    if (this.indexManette >= 0) m = manettes[this.indexManette] ?? null;
    if (!m) {
      for (const g of manettes) {
        if (g && g.connected) {
          m = g;
          this.indexManette = g.index;
          this.manetteConnectee = true;
          this.nomManette = g.id;
          break;
        }
      }
    }

    let gx = 0,
      gy = 0,
      dx = 0,
      dy = 0,
      rt = 0,
      lt = 0;
    const boutons: boolean[] = [];
    if (m) {
      [gx, gy] = zoneMorte(m.axes[0] ?? 0, m.axes[1] ?? 0);
      [dx, dy] = zoneMorte(m.axes[2] ?? 0, m.axes[3] ?? 0);
      for (let i = 0; i < m.buttons.length; i++) boutons[i] = m.buttons[i].pressed;
      rt = m.buttons[7]?.value ?? 0;
      lt = m.buttons[6]?.value ?? 0;
      const active = Math.abs(gx) + Math.abs(gy) + Math.abs(dx) + Math.abs(dy) + rt + lt > 0.05 || boutons.some((b) => b);
      if (active) this.mode = 'manette';

      const front = (i: number) => boutons[i] && !this.boutonsPrecedents[i];
      if (front(0)) this.appuis.add('saut');
      if (front(2) || front(5)) this.appuis.add('propulsion');
      if (front(3)) this.appuis.add('planeur');
      if (front(11)) this.appuis.add('recentrer');
      if (front(8)) this.appuis.add('aide');
      if (front(9)) this.appuis.add('pause');
      if (front(12)) this.appuis.add('reapparaitre');
      if (front(14)) this.appuis.add('tenuePrecedente');
      if (front(15)) this.appuis.add('tenueSuivante');
      const ltBas = lt > 0.45;
      if (ltBas && !this.gachetteGauchePrecedente) this.appuis.add('perche');
      this.gachetteGauchePrecedente = ltBas;
      this.boutonsPrecedents = boutons;
    }

    // Clavier : ZQSD sur AZERTY = WASD physiques (on lit les codes, pas les lettres).
    const t = this.touches;
    const kx = (t.has('KeyD') || t.has('ArrowRight') ? 1 : 0) - (t.has('KeyA') || t.has('ArrowLeft') ? 1 : 0);
    const ky = (t.has('KeyW') || t.has('ArrowUp') ? 1 : 0) - (t.has('KeyS') || t.has('ArrowDown') ? 1 : 0);
    const kn = Math.hypot(kx, ky) || 1;

    if (this.mode === 'manette' && m) {
      this.stickX = gx;
      this.stickY = -gy;
      this.cameraX = dx;
      this.cameraY = dy;
      this.balancer = rt > 0.3 || this.clicGauche || t.has('ShiftLeft');
      this.plongeon = !!boutons[1] || t.has('KeyC');
    } else {
      this.stickX = kx / kn;
      this.stickY = ky / kn;
      this.cameraX = 0;
      this.cameraY = 0;
      this.balancer = this.clicGauche || t.has('ShiftLeft') || t.has('ShiftRight');
      this.plongeon = t.has('KeyC') || t.has('ControlLeft');
    }
  }

  /** Vrai si l'action a été déclenchée depuis la dernière consommation. */
  consommer(action: Action): boolean {
    if (this.appuis.has(action)) {
      this.appuis.delete(action);
      return true;
    }
    return false;
  }

  /** Tenue demandée au clavier (index), une seule fois. */
  consommerChoixTenue(): number | null {
    const c = this.choixTenue;
    this.choixTenue = null;
    return c;
  }

  lireSouris(): [number, number] {
    const r: [number, number] = [this.sourisX, this.sourisY];
    this.sourisX = 0;
    this.sourisY = 0;
    return r;
  }

  vibrer(faible: number, fort: number, duree: number) {
    if (this.mode !== 'manette' || this.indexManette < 0) return;
    const m = navigator.getGamepads()[this.indexManette];
    const act = m?.vibrationActuator as
      | { playEffect?: (type: string, p: Record<string, number>) => Promise<unknown> }
      | undefined;
    act?.playEffect?.('dual-rumble', { duration: duree, weakMagnitude: faible, strongMagnitude: fort })?.catch(() => {});
  }

  /** Pour les tests automatisés : injecter des appuis. */
  simulerAppui(a: Action) {
    this.appuis.add(a);
  }
}
