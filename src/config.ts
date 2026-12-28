/**
 * Every tunable number in the game. Units are metres, seconds and radians
 * unless a name says otherwise. Nothing here may import from Three.js or the DOM.
 */
const FT = 0.3048;
const DEG = Math.PI / 180;

export const CONFIG = {
  sim: {
    /** Fixed simulation rate. Rendering interpolates between ticks. */
    hz: 60,
    /** After a long stall, drop time rather than simulating a huge backlog. */
    maxStepsPerFrame: 6,
  },

  /** Book dimensions, multiplied by the pitch scale setting unless noted. */
  pitch: {
    defaultScale: 2,
    scaleOptions: [1, 1.5, 2, 2.5, 3],
    length: 500 * FT,
    width: 180 * FT,
    centreCircleRadius: 15 * FT,
    /** Distance from the tip of the oval to the line of hoops. */
    hoopInset: 25 * FT,
    hoopHeight: 50 * FT,
    /** The scoring area is everything this close to the middle hoop's base. */
    scoringAreaRadius: 70 * FT,
    /** Not scaled: sized against the rider, so Keepers have a fair job on every pitch. */
    hoopSpacing: 8.6,
    hoopRadius: 2.1,
    hoopTube: 0.16,
    poleRadius: 0.2,
    /** Riders may cross the boundary by this much before the crowd barrier stops them. */
    runOff: 9,
    /** Climbing fades out between these two heights. */
    softCeiling: 85,
    hardCeiling: 100,
  },

  flight: {
    riderRadius: 0.65,
    minHeight: 1.1,

    cruiseSpeed: 25,
    boostSpeed: 38,
    /** Extra top speed in a vertical dive, and the loss in a vertical climb. */
    diveBonus: 9,
    climbPenalty: 6,
    acceleration: 21,
    boostAcceleration: 34,
    brake: 32,
    /** Gentle slowdown with no key held, so momentum carries. */
    coastDrag: 3.5,
    overspeedDrag: 12,

    strafeSpeed: 13,
    climbSpeed: 13,
    /** How fast sideways and vertical drift settles. Lower means more slide. */
    grip: 3.6,
    /** Share of forward speed that turns with the broom. The rest becomes slide. */
    carve: 0.72,

    maxPitch: 80 * DEG,
    turnRate: 2.7,
    boostTurnRate: 1.8,
    turnGain: 6.5,
    turnResponse: 18,

    maxBank: 58 * DEG,
    strafeBank: 24 * DEG,
    bankResponse: 7,

    /** Stamina runs from 0 to 1. */
    staminaDrain: 0.24,
    staminaRecharge: 0.15,
    staminaDelay: 0.7,
    /** Once emptied, boost stays off until stamina recovers to this level. */
    staminaUnlock: 0.25,

    dodgeTime: 0.5,
    dodgeSpeed: 25,
    dodgeGrip: 11,
    dodgeCooldown: 1.6,

    /** Sloth Grip Roll: time to swing under the broom, and what it costs. */
    slothTime: 0.28,
    slothSpeedFactor: 0.75,
    slothTurnFactor: 0.6,

    /** Speed toward a surface is limited to distance times this rate. */
    groundCushion: 7,
    barrierCushion: 3,
    ceilingCushion: 2.2,
  },

  match: {
    chasers: 3,
    beaters: 2,
    snitchPoints: 150,
    goalPoints: 10,
    /** Riders hover for this long before the Quaffle is released. */
    kickoffDelay: 3,
    kickoffToss: 15,
    /** Sideways drift of the toss, so neither side can predict it. */
    kickoffDrift: 2.5,
    /** Celebration time before the conceding Keeper gets the Quaffle. */
    goalPause: 2.6,
    /** A Keeper restarting play cannot be robbed for this long. */
    restartProtection: 5,
    /** After an award, only that team may take the Quaffle for this long. */
    reservedTime: 8,
  },

  quaffle: {
    radius: 0.24,
    /** Light gravity, then a gentle top falling speed: it is charmed to sink slowly. */
    gravity: 4,
    fallSpeed: 4.5,
    fallDrag: 1.6,
    bounce: 0.55,
    /** Physics steps per tick, so a fast ball cannot skip through a rim or a hand. */
    substeps: 4,
  },

  bludger: {
    count: 2,
    /** Drawn and hit larger than life, so it can be seen coming. */
    radius: 0.3,
    substeps: 4,
    /** Slower than a cruising broom: you can outrun one, but not while dawdling. */
    huntSpeed: 23,
    huntTurn: 1.7,
    acceleration: 16,
    turningSpeedShare: 0.2,
    /** Difficulty scales the hunting speed for everyone on the pitch. */
    pace: { easy: 0.45, normal: 1, hard: 1.1 },
    retargetEvery: 0.4,
    loyalty: 6,
    sharePenalty: 18,

    /** Body centre above the broom, and how far below it a hanging rider is. */
    bodyHeight: 0.45,
    slothDrop: 0.85,
    /** How quickly a Bludger adjusts to a rider hanging below the broom. */
    heightResponse: 0.7,
    hitRadius: 0.85,
    stunTime: 1.3,
    /** After recovering, a rider is left alone for this long. */
    stunSafe: 7,
    kick: 11,
    /** Dazed after a hit; divided by the pace, so longer on Easy. */
    restTime: 8,
    restSpeed: 9,

    /** Beater's swing: hold to wind up, release to swing. */
    windUp: 0.6,
    swingTime: 0.3,
    swingReach: 3.4,
    swingCooldown: 0.7,
    /** Contact in the first part of the swing is clean and faster. */
    cleanShare: 0.45,
    cleanBonus: 1.12,
    struckSpeedMin: 32,
    struckSpeedMax: 48,
    struckTime: 1.8,
    struckTurn: 0.5,
    aimCone: 0.4,
    aimRange: 75,
    /** A Bludger this close makes the secondary action a Backbeat; otherwise it guards a teammate. */
    backbeatRange: 11,
    backbeatPower: 0.6,

    doubleReach: 7,
    doubleBonus: 1.35,
    doubleStun: 1.5,
    joinRange: 28,

    guardRange: 45,
    guardTime: 4,
    guardCooldown: 3,
    /** Your warning appears when a Bludger after you is this close. */
    warnRange: 45,
  },

  referee: {
    /** Time to read the call before the penalty is set up. */
    announce: 3.2,
    penaltyTime: 18,
    /** After the throw, how long the Quaffle may still go in. */
    penaltyFlight: 3.5,
    lineSpacing: 7,
    /** No further calls for this long after a penalty. */
    quiet: 12,
    lockDistance: 1.8,
    snitchReach: 1.9,
    snitchTouch: 0.8,
    /** With full fouls, a Keeper behind the hoop may not touch it this close to the ring. */
    hoopMouth: 1.1,
    /** Cones are cosines: closer to 1 is narrower. */
    full: { stoogingTime: 1.2, blurtingTime: 0.7, asternCone: 0.88, ramSpeed: 17, elbowLimit: 2, crowdTime: 1.1 },
    relaxed: { stoogingTime: 3, blurtingTime: 1.4, asternCone: 0.96, ramSpeed: 26, elbowLimit: 3, crowdTime: 0.7 },
    /** An elbow is forgotten after this long. */
    elbowMemory: 7,
    /** A rammer flies this directly at the victim, who is moving into it far less. */
    ramAim: 0.85,
    ramShare: 0.4,
  },

  practice: {
    goals: { chaser: 5, beater: 5, keeper: 5, seeker: 3 },
    resetDelay: 1.4,
    looseTime: 4,
    attackTime: 20,
    bludgerRest: 1.5,
    /** Match time the Snitch behaves as if it were: half tired. */
    snitchTime: 350,
  },

  snitch: {
    radius: 0.13,
    substeps: 4,
    /** Seconds from the start: glimpses from about a minute, catchable sightings from about three. */
    firstGlimpse: [55, 70],
    glimpseTime: [1.6, 2.6],
    glimpseGap: [18, 32],
    sightingsFrom: 180,
    /** Fully tired by now. Pairs below run from fresh to tired. */
    tiredAt: 480,
    sightingTime: [8, 20],
    sightingGap: [34, 9],
    /** A Seeker this close keeps it in view, up to the longest sighting. */
    chasedRange: 22,
    longestSighting: [13, 60],
    cruiseSpeed: 15,
    topSpeed: [50, 24],
    agility: [9, 3],
    jinkEvery: [0.45, 1.3],
    jinkShare: 1.1,
    evadeRange: 13,
    roam: 0.78,
    minHeight: 7,
    maxHeight: 48,
    /** Difficulty scales its speed for both Seekers. */
    pace: { easy: 0.68, normal: 1, hard: 1.08 },
    catchRadius: 2.1,

    feintTime: 4.5,
    feintCooldown: 25,
    feintRange: 45,
    crashHeight: 3.6,
    crashPitch: 0.5,
    crashSpeed: 12,
    crashStun: 3,
  },

  actions: {
    /** The aim ray passes this far above the rider; the camera sits on the same ray. */
    aimHeight: 1.75,

    chargeTime: 0.85,
    shotSpeedMin: 27,
    shotSpeedMax: 47,
    /** Share of the rider's own speed added to a throw. */
    throwCarry: 0.3,
    /** Where a throw converges with the aim ray when no hoop is aimed at. */
    throwRange: 70,
    /** Shots passing within this many hoop radii bend part of the way to the middle. */
    aimAssistRadius: 2.2,
    aimAssist: 0.45,
    fakeCooldown: 0.5,

    passSpeed: 34,
    passMaxLead: 2.5,
    passCone: 0.9,
    reverseCone: 1.25,
    ployMinDrop: 3,
    ployMaxAside: 22,

    /** Distance at which a rider gathers the Quaffle, by situation. */
    catchRadius: 1.35,
    receiverRadius: 2.3,
    reachRadius: 2.5,
    keeperRadius: 1.8,
    diveRadius: 2.8,
    starfishRadius: 2.9,
    /** Faster than this, relative to the rider, and it is knocked away instead. */
    chaserCatchSpeed: 46,
    keeperCatchSpeed: 40,
    diveCatchSpeed: 52,
    punchSpeed: 19,
    /** A thrower cannot catch their own throw straight away. */
    throwLockout: 0.4,
    /** Carrying the Quaffle is a little slower for everyone, so passing beats running alone. */
    carrySpeedFactor: 0.9,

    reachTime: 0.3,
    reachCooldown: 0.9,
    stealReach: 2.7,
    stealChance: 0.5,
    /** Nobody can steal within this long of a catch. */
    stealGrace: 0.7,

    bargeRange: 5,
    /** Shoulder to shoulder: the target must be beside you, not dead ahead or behind. */
    bargeMaxForward: 0.8,
    bargeLunge: 15,
    bargeTime: 0.4,
    bargeKick: 13,
    bargeDropChance: 0.55,
    bargeCooldown: 2.4,

    diveLunge: 21,
    diveTime: 0.65,
    diveCooldown: 1.3,
    starfishTime: 1.6,
    starfishCooldown: 2.4,
    starfishSpeedFactor: 0.35,
  },

  /** Difficulty changes reactions, accuracy and decisions. Flight limits are shared by everyone. */
  ai: {
    /** Your AI teammates always play at this level. */
    teammateLevel: 'normal',
    levels: {
      // stealSettle: time before a defender first tries to rob a new carrier.
      // standOff: how much room they give until then. chase: whether they sprint after the ball.
      // foulChance: how often an AI rider gives in to a foul when tempted.
      // batFocus: how strongly a Beater picks out the Quaffle carrier, in metres of preference.
      // keeperDrift: how far the Keeper wanders side to side instead of covering the angle.
      // Weaker players shoot from too far out, and panic into passes that are not really on.
      easy: {
        reaction: 0.9, thinkEvery: 0.7, shotError: 0.1, passError: 0.09, shotRangeMin: 28, shotRangeMax: 58,
        pressure: 11, passOpen: 3, passGain: -30, judgement: 0.3, fakeChance: 0, trickChance: 0.1,
        stealEvery: 7, stealSettle: 7, standOff: 9, chase: false, bargeChance: 0,
        diveChance: 0.1, biteChance: 1, keeperError: 3, starfish: false, keeperDrift: 6,
        batEvery: 25, batError: 0.8, batFocus: 0, foulChance: 0.12, evadeChance: 0.1, teamwork: 0,
        spotRange: 45, spotDelay: 7, grabError: 4, grabEvery: 7, feintChance: 0, feintBite: 0.95,
        boostReserve: 0.6, dodgeChance: 0.1,
      },
      normal: {
        reaction: 0.32, thinkEvery: 0.3, shotError: 0.034, passError: 0.025, shotRangeMin: 22, shotRangeMax: 44,
        pressure: 8, passOpen: 5.5, passGain: -15, judgement: 0.7, fakeChance: 0.15, trickChance: 0.4,
        stealEvery: 1.4, stealSettle: 0, standOff: 0, chase: true, bargeChance: 0.4,
        diveChance: 0.75, biteChance: 0.5, keeperError: 0.8, starfish: true, keeperDrift: 0,
        batEvery: 6, batError: 0.09, batFocus: 35, foulChance: 0.08, evadeChance: 0.45, teamwork: 0.5,
        spotRange: 140, spotDelay: 2.4, grabError: 1.6, grabEvery: 2, feintChance: 0.02, feintBite: 0.6,
        boostReserve: 0.35, dodgeChance: 0.35,
      },
      hard: {
        reaction: 0.18, thinkEvery: 0.18, shotError: 0.02, passError: 0.01, shotRangeMin: 18, shotRangeMax: 33,
        pressure: 7, passOpen: 6.5, passGain: -8, judgement: 0.95, fakeChance: 0.3, trickChance: 0.7,
        stealEvery: 0.95, stealSettle: 0, standOff: 0, chase: true, bargeChance: 0.65,
        diveChance: 0.95, biteChance: 0.25, keeperError: 0.35, starfish: true, keeperDrift: 0,
        batEvery: 3.5, batError: 0.03, batFocus: 50, foulChance: 0.04, evadeChance: 0.75, teamwork: 0.85,
        spotRange: 220, spotDelay: 0.4, grabError: 0, grabEvery: 0.9, feintChance: 0.035, feintBite: 0.3,
        boostReserve: 0.1, dodgeChance: 0.7,
      },
    },
    /** Opponents need this much longer to read a Reverse Pass or Porskoff Ploy. */
    trickDelay: 0.35,
    keeperStandOff: 3.5,
    /** Coming out to meet an attacker narrows the angle, up to this far from the hoops. */
    keeperAdvance: 11,
    keeperAdvanceShare: 0.3,
    keeperHoldTime: 1.4,
    spacing: 7,
  },

  camera: {
    /** Pull toward the ball while the camera is locked, and how fast a mouse nudge fades. */
    lockResponse: 9,
    lockNudgeFade: 1.6,
    distance: 6.6,
    speedDistance: 1.6,
    fov: 68,
    boostFov: 90,
    fovResponse: 4,
    /** The camera trails acceleration by this many seconds of velocity. */
    lagSeconds: 0.05,
    lagResponse: 7,
    rollShare: 0.16,
    stunRock: 0.1,
    minHeight: 0.7,
    /** Time to take in the catch before the results appear. */
    resultsDelay: 3,
    menuOrbitSpeed: 0.045,
  },

  input: {
    /** Radians per pixel at sensitivity 1. */
    mouseRadiansPerPixel: 0.0021,
    /** Some browsers report rare huge deltas under pointer lock. */
    maxPixelsPerEvent: 250,
    sensitivityMin: 0.2,
    sensitivityMax: 3,
    /** Chrome refuses to re-lock the pointer for a moment after Esc. */
    lockRetryDelayMs: 300,
    lockRetries: 6,
  },

  audio: {
    defaultVolume: 0.6,
    /** Levels of the continuous sounds, and how far off a hit can be heard. */
    wind: 0.3,
    crowd: {
      /** Constant chatter, and the loudest the roar and applause get. */
      murmur: 0.8,
      roar: 1.15,
      applause: 0.75,
      gasp: 0.8,
      chant: 0.85,
      cheerSeconds: 3.2,
      clapSeconds: 4,
      firstChant: 12,
      chantGap: [18, 34],
      practiceShare: 0.3,
    },
    bludger: 0.3,
    snitch: 0.07,
    hearing: 90,
  },

  render: {
    /** A rider who jumps further than this in one tick was moved, not flown. */
    snapDistance: 5,
    maxPixelRatio: 2,
    minPixelRatio: 0.75,
    /** Lower resolution when frames average slower than this; raise when faster. */
    slowFrameMs: 18.5,
    fastFrameMs: 17.2,
    adaptEverySeconds: 1.5,
    shadowMapSize: 2048,
    shadowRange: 55,
    viewDistance: 1800,
    curtainRange: 26,
    windStreaks: 70,
    windFromSpeed: 16,
  },

  stadium: {
    /** Gap between the pitch boundary and the front of the stands. */
    standOffset: 14,
    wallHeight: 7,
    rows: 9,
    rowDepth: 1.9,
    rowRise: 1.75,
    crowdSpacing: 1.35,
    crowdFill: 0.86,
    towers: 14,
    towerHeight: 40,
    boundaryPosts: 44,
    boundaryPostHeight: 11,
  },
} as const;

export type FlightConfig = typeof CONFIG.flight;
export type Difficulty = keyof typeof CONFIG.ai.levels;
export type FoulSetting = 'full' | 'relaxed';
export type AiLevel = (typeof CONFIG.ai.levels)[Difficulty];

export interface TeamInfo {
  name: string;
  short: string;
  primary: number;
  secondary: number;
}

/** Original teams. Team 0 defends the -x end, team 1 the +x end. */
export const TEAMS: readonly [TeamInfo, TeamInfo] = [
  { name: 'Thornmere Herons', short: 'HERONS', primary: 0x14707a, secondary: 0xf0e6cf },
  { name: 'Cinderwick Foxes', short: 'FOXES', primary: 0xdb7424, secondary: 0x2a2530 },
];
