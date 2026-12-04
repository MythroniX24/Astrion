import type { ShipId } from '../types/game';

/**
 * Physical & Structural Airframe Aerodynamic Profile per Ship Class.
 * Defines the wing planform, nose bluntness radius (Sutton-Graves stagnation heating),
 * de Laval nozzle expansion area ratio, and structural heating zone weights.
 */
export interface AirframeAeroProfile {
  shipId: ShipId;
  /** Reference wing planform area S (m^2, scaled for game velocity envelope) */
  planformArea: number;
  /** Wing aspect ratio AR = b^2 / S (influences lift slope and induced drag) */
  aspectRatio: number;
  /** Oswald span efficiency factor e (0.72..0.88) */
  oswaldEfficiency: number;
  /** Effective nose stagnation radius R_n in meters (Sutton-Graves heating scales with 1/sqrt(R_n)) */
  noseRadiusM: number;
  /** Wing leading-edge sweep angle in degrees (influences leading-edge shock attachment & wave drag) */
  wingSweepDeg: number;
  /** Zero-lift parasitic drag coefficient C_D0 */
  parasiticDragCd0: number;
  /** Maximum lift coefficient before stall */
  maxLiftCoeff: number;
  /** Critical stall angle of attack in radians */
  stallAngleRad: number;
  /** Aerodynamic weathervane pitch/yaw restoring stability torque coefficient */
  weathervaneStability: number;
  /** Ship-class aerodynamic lift authority (blunt heavy hulls produce far less lift than delta lifting bodies) */
  liftAuthorityFactor: number;
  /** Center of Pressure longitudinal offset behind Center of Mass (meters, positive = statically stable) */
  centerOfPressureOffsetZ: number;
  /** De Laval nozzle exit-to-throat expansion ratio (epsilon = A_e / A_t) */
  nozzleExpansionRatio: number;
  /** Vacuum Specific Impulse Isp_vac (seconds) */
  ispVacuumSec: number;
  /** Sea-level (1 atm) Specific Impulse Isp_sl (seconds) */
  ispSeaLevelSec: number;
  /** Structural thermal distribution weights (nose, wingLeadingEdges, ventralBelly) */
  thermalZoneWeights: {
    nose: number;
    wingLeadingEdge: number;
    ventralBelly: number;
  };
}

export const AIRFRAME_AERO_PROFILES: Record<ShipId, AirframeAeroProfile> = {
  vanguard: {
    shipId: 'vanguard',
    planformArea: 0.036,
    aspectRatio: 3.4,
    oswaldEfficiency: 0.82,
    noseRadiusM: 0.42,
    wingSweepDeg: 38,
    parasiticDragCd0: 0.022,
    maxLiftCoeff: 1.38,
    stallAngleRad: 0.48, // ~27.5 deg delta-wing vortex lift
    weathervaneStability: 1.25,
    liftAuthorityFactor: 1.0,
    centerOfPressureOffsetZ: 1.15,
    nozzleExpansionRatio: 22.0,
    ispVacuumSec: 465,
    ispSeaLevelSec: 382,
    thermalZoneWeights: {
      nose: 1.0,
      wingLeadingEdge: 0.92,
      ventralBelly: 0.78,
    },
  },
  valkyrie: {
    shipId: 'valkyrie',
    planformArea: 0.031,
    aspectRatio: 4.2,
    oswaldEfficiency: 0.86,
    noseRadiusM: 0.28, // sharp needle nose -> higher nose stagnation heat concentration
    wingSweepDeg: 46,
    parasiticDragCd0: 0.017,
    maxLiftCoeff: 1.44,
    stallAngleRad: 0.45,
    weathervaneStability: 1.45,
    liftAuthorityFactor: 0.96,
    centerOfPressureOffsetZ: 1.35,
    nozzleExpansionRatio: 28.0,
    ispVacuumSec: 490,
    ispSeaLevelSec: 395,
    thermalZoneWeights: {
      nose: 1.15,
      wingLeadingEdge: 0.88,
      ventralBelly: 0.72,
    },
  },
  titan: {
    shipId: 'titan',
    planformArea: 0.052,
    aspectRatio: 2.3,
    oswaldEfficiency: 0.75,
    noseRadiusM: 0.85, // blunt armored prow -> broad bow shock
    wingSweepDeg: 28,
    parasiticDragCd0: 0.035,
    maxLiftCoeff: 1.12,
    stallAngleRad: 0.42,
    weathervaneStability: 0.95,
    liftAuthorityFactor: 0.58, // heavy armored gunship — blunt hull relies more on thrust than wing lift
    centerOfPressureOffsetZ: 0.82,
    nozzleExpansionRatio: 18.0,
    ispVacuumSec: 440,
    ispSeaLevelSec: 375,
    thermalZoneWeights: {
      nose: 0.95,
      wingLeadingEdge: 0.85,
      ventralBelly: 0.94,
    },
  },
  phantom: {
    shipId: 'phantom',
    planformArea: 0.044,
    aspectRatio: 3.8,
    oswaldEfficiency: 0.88,
    noseRadiusM: 0.35, // sharp chine leading edge
    wingSweepDeg: 52, // high-sweep stealth flying wing
    parasiticDragCd0: 0.015,
    maxLiftCoeff: 1.52,
    stallAngleRad: 0.52, // strong chine vortex lift at high AoA
    weathervaneStability: 1.35,
    liftAuthorityFactor: 1.18, // full-span stealth lifting-body wing
    centerOfPressureOffsetZ: 1.28,
    nozzleExpansionRatio: 25.0,
    ispVacuumSec: 480,
    ispSeaLevelSec: 390,
    thermalZoneWeights: {
      nose: 0.96,
      wingLeadingEdge: 1.12, // full-span swept chine leading edges carry dominant shock
      ventralBelly: 0.86,
    },
  },
};

export interface ThrusterSimulationInput {
  dt: number;
  shipId?: ShipId;
  /** Commanded forward throttle (-1..1 from keyboard/stick) */
  commandThrottle: number;
  /** Sustained throttle slider (0..1) */
  cruiseThrottleSlider: number;
  /** Active boost flag */
  isBoosting: boolean;
  /** Dedicated Brake button held */
  brakeHeld: boolean;
  /** Normalized atmospheric pressure/density factor (0 in vacuum .. 2.5 in dense lower atmosphere) */
  atmosphereFactor: number;
  /** Current spool state from previous step (0..1.6) */
  currentMainSpool: number;
  /** Current retro-thruster spool state from previous step (0..1) */
  currentRetroSpool: number;
  /** Nominal vacuum main engine thrust force magnitude (m/s^2 * mass) */
  nominalMainThrustForce: number;
  /** Nominal RCS / retro thrust force magnitude (m/s^2 * mass) */
  nominalRcsThrustForce: number;
  /** Ship forward unit vector */
  forward: { x: number; y: number; z: number };
  /** Ship current velocity vector */
  velocity: { x: number; y: number; z: number };
}

export interface ThrusterSimulationResult {
  /** Actual spooled main thruster output (0..1.55). Always 0 when brakeHeld is true! */
  mainSpool: number;
  /** Forward-facing retro-brake thruster output (0..1.0) */
  retroSpool: number;
  /** Effective nozzle Specific Impulse Isp at current ambient pressure (seconds) */
  effectiveIspSec: number;
  /** Thrust efficiency multiplier from de Laval nozzle pressure term (0.80..1.08) */
  nozzlePressureMultiplier: number;
  /** Plume radial expansion ratio (wide under-expanded in vacuum ~1.35, compressed in atmosphere ~0.78) */
  plumeExpansionRatio: number;
  /** Supersonic Mach shock-diamond visibility intensity (0..1) */
  machDiamondIntensity: number;
  /** Net world-space propulsion force vector (main nozzle + retro braking) */
  propulsionForce: { x: number; y: number; z: number };
  /** Updated cruise throttle slider (bleeds down smoothly when brake is held) */
  nextCruiseThrottleSlider: number;
}

/**
 * Simulates physical de Laval Rocket & Magnetoplasmadynamic Thruster Gas Dynamics:
 * - Thrust equation: F = m_dot * V_e + (P_e - P_a) * A_e
 * - Altitude-dependent Specific Impulse (Isp_vac vs Isp_sl) and nozzle exit backpressure losses
 * - Turbine & plasma-valve spool inertia (fast spool-up, crisp cutoff on Brake)
 * - Dedicated Brake Cutoff Law: holding Brake immediately shuts off main rear thrusters (0 output)
 *   and ignites forward-facing retro-braking thrusters opposing the velocity vector.
 */
export function stepThrusterGasDynamics(input: ThrusterSimulationInput): ThrusterSimulationResult {
  const profile = AIRFRAME_AERO_PROFILES[input.shipId ?? 'vanguard'] ?? AIRFRAME_AERO_PROFILES.vanguard;
  const dt = Math.max(0.0001, Math.min(0.1, input.dt));
  const atmoClamped = Math.max(0, Math.min(2.5, input.atmosphereFactor));

  // 1. De Laval Nozzle Backpressure & Specific Impulse (F = m_dot * V_e + (P_e - P_a) * A_e)
  // Ambient pressure ratio P_a / P_0
  const ambientPressureAtm = atmoClamped;
  const ispVac = profile.ispVacuumSec;
  const ispSl = profile.ispSeaLevelSec;
  const effectiveIspSec = Math.max(
    ispSl * 0.78,
    ispVac - (ispVac - ispSl) * Math.min(1.4, ambientPressureAtm)
  );
  // Nozzle pressure efficiency multiplier relative to vacuum baseline
  const nozzlePressureMultiplier = effectiveIspSec / ispVac;

  // 2. Plume Prandtl-Meyer Expansion & Supersonic Mach Shock Diamonds
  // In vacuum (P_a = 0), exhaust is under-expanded and bells outward (plumeExpansionRatio > 1.15).
  // In planetary atmosphere (P_a > 0), ambient pressure compresses the jet boundary and forms
  // standing oblique shock waves (Mach diamonds).
  const plumeExpansionRatio = Math.max(
    0.76,
    1.28 - Math.min(1.2, ambientPressureAtm) * 0.42
  );

  // 3. Brake Cutoff & Commanded Main vs Retro Throttle
  let nextCruiseSlider = Math.max(0, Math.min(1, input.cruiseThrottleSlider));
  let targetMainThrottle = 0;
  let targetRetroThrottle = 0;

  const forwardSpeed =
    input.velocity.x * input.forward.x +
    input.velocity.y * input.forward.y +
    input.velocity.z * input.forward.z;
  const totalSpeed = Math.hypot(input.velocity.x, input.velocity.y, input.velocity.z);

  if (input.brakeHeld) {
    // CRITICAL RULE: Holding Brake cuts main rear thrusters to 0 and bleeds down cruise throttle
    targetMainThrottle = 0;
    nextCruiseSlider = Math.max(0, nextCruiseSlider - dt * 1.85);
    // Fire retro-thrusters proportional to remaining speed so ship comes to a smooth halt
    targetRetroThrottle = totalSpeed > 0.35 ? Math.min(1.0, 0.25 + totalSpeed / 45) : 0;
  } else {
    if (input.commandThrottle < -0.02) {
      // Explicit reverse thrust command ('S' key or reverse throttle)
      targetMainThrottle = 0;
      targetRetroThrottle = Math.min(1.0, Math.abs(input.commandThrottle));
    } else {
      const positiveCommand = Math.max(0, input.commandThrottle);
      targetMainThrottle = Math.max(positiveCommand, nextCruiseSlider);
      if (input.isBoosting) {
        targetMainThrottle = Math.max(targetMainThrottle, 1.0) * 1.68;
      }
      targetRetroThrottle = 0;
    }
  }

  // 4. Turbine & Plasma Valve Spool Dynamics
  // When Brake is pressed, fuel valve shuts immediately (fast cutoff lambda = 34)
  const mainSpoolLambda = input.brakeHeld
    ? 34.0
    : targetMainThrottle > input.currentMainSpool
    ? 22.0
    : 14.0;
  const mainAlpha = 1 - Math.exp(-mainSpoolLambda * dt);
  let mainSpool = input.currentMainSpool + (targetMainThrottle - input.currentMainSpool) * mainAlpha;
  if (input.brakeHeld && mainSpool < 0.03) {
    mainSpool = 0;
  }
  if (mainSpool < 0.002) {
    mainSpool = 0;
  }

  const retroSpoolLambda = targetRetroThrottle > input.currentRetroSpool ? 20.0 : 14.0;
  const retroAlpha = 1 - Math.exp(-retroSpoolLambda * dt);
  let retroSpool = input.currentRetroSpool + (targetRetroThrottle - input.currentRetroSpool) * retroAlpha;
  if (retroSpool < 0.002) {
    retroSpool = 0;
  }

  // Mach shock diamonds intensify at high exit velocity (high spool + atmospheric compression,
  // plus magnetic pinch nodes in vacuum afterburner)
  const machDiamondIntensity =
    mainSpool <= 0.01
      ? 0
      : Math.min(
          1.0,
          (0.45 + 0.55 * Math.min(1, ambientPressureAtm * 0.85 + 0.35)) *
            Math.min(1.0, mainSpool / 1.15)
        );

  // 5. Compute World-Space Net Propulsion Force Vector
  let fx = 0;
  let fy = 0;
  let fz = 0;

  if (mainSpool > 0) {
    const effectiveMainMag =
      input.nominalMainThrustForce * nozzlePressureMultiplier * mainSpool;
    fx += input.forward.x * effectiveMainMag;
    fy += input.forward.y * effectiveMainMag;
    fz += input.forward.z * effectiveMainMag;
  }

  if (retroSpool > 0) {
    if (input.brakeHeld) {
      // Dedicated Retro-Braking opposes the entire 3D velocity vector (arresting both forward and drift speed)
      if (totalSpeed > 0.25) {
        const invSpd = 1 / totalSpeed;
        // High-authority retro braking force that scales smoothly near zero to prevent overshoot jitter
        const nearZeroTaper = Math.min(1.0, totalSpeed / 12.0);
        const brakeForceMag =
          (input.nominalMainThrustForce * 0.85 + input.nominalRcsThrustForce * 0.65) *
          retroSpool *
          nearZeroTaper;
        fx -= input.velocity.x * invSpd * brakeForceMag;
        fy -= input.velocity.y * invSpd * brakeForceMag;
        fz -= input.velocity.z * invSpd * brakeForceMag;
      }
    } else {
      // Manual reverse thrust ('S') pushes backward along -forward axis
      const reverseMag = input.nominalRcsThrustForce * 1.05 * retroSpool;
      // Prevent reverse acceleration past -45% max reverse speed if desired
      const revScale = forwardSpeed < -140 ? 0.25 : 1.0;
      fx -= input.forward.x * reverseMag * revScale;
      fy -= input.forward.y * reverseMag * revScale;
      fz -= input.forward.z * reverseMag * revScale;
    }
  }

  return {
    mainSpool,
    retroSpool,
    effectiveIspSec,
    nozzlePressureMultiplier,
    plumeExpansionRatio,
    machDiamondIntensity,
    propulsionForce: { x: fx, y: fy, z: fz },
    nextCruiseThrottleSlider: nextCruiseSlider,
  };
}

export interface AerodynamicsSimulationInput {
  dt: number;
  shipId?: ShipId;
  /** Normalized atmospheric density factor (0 in vacuum .. 2.5 in dense atmosphere) */
  atmosphereFactor: number;
  /** Relative airflow velocity vector v_rel = v_ship - v_wind in world space */
  relativeVelocity: { x: number; y: number; z: number };
  /** Ship unit forward axis in world space */
  forward: { x: number; y: number; z: number };
  /** Ship unit up (dorsal) axis in world space */
  up: { x: number; y: number; z: number };
  /** Ship unit right (starboard) axis in world space */
  right: { x: number; y: number; z: number };
  /** Base dragArea from ShipStats */
  statDragArea: number;
  /** Ship mass in metric tonnes */
  shipMass: number;
  /** Previous normalized reentry heat (0..100) */
  currentReentryHeat: number;
  /** Optional local planetary atmospheric temperature in Kelvin (defaults to 288K Earth standard) */
  ambientTempK?: number;
  /** Optional specific gas constant ratio (R_spec / R_Earth): >1 for H2/He giants, <1 for heavy CO2/SO2 */
  gasSpecificConstantRatio?: number;
  /** Optional physical air density rho in kg/m^3 (defaults to atmosphereFactor * 1.225 kg/m^3) */
  airDensityKgM3?: number;
  /** Optional gas adiabatic index gamma = Cp/Cv (defaults to 1.40) */
  adiabaticGamma?: number;
}

export interface StructuralThermalDistribution {
  /** Normalized total thermal intensity (0..1) */
  overallIntensity: number;
  /** Stagnation nose cap heat intensity (0..1.35) */
  noseStagnationHeat: number;
  /** Swept wing leading-edge shock heat intensity (0..1.35) */
  wingLeadingEdgeHeat: number;
  /** Ventral heat-shield belly intensity (increases with positive Angle of Attack alpha) (0..1.35) */
  ventralBellyHeat: number;
  /** Dorsal upper fuselage heat intensity (rises during negative AoA inverted dives) (0..1.35) */
  dorsalTopHeat?: number;
  /** Port wing/flank heat intensity (rises with port sideslip) (0..1.35) */
  portFlankHeat?: number;
  /** Starboard wing/flank heat intensity (rises with starboard sideslip) (0..1.35) */
  starboardFlankHeat?: number;
  /** Unit vector in ship local body frame (+X right, +Y up, -Z forward) pointing into oncoming airflow */
  airflowDirBody?: { x: number; y: number; z: number };
  /** Convective stagnation heat flux in MW/m^2 (Sutton-Graves correlation) */
  heatFluxMwPerM2: number;
}

export interface AerodynamicsSimulationResult {
  /** Angle of Attack alpha in radians (positive = nose pitched up above airflow vector) */
  aoaRad: number;
  /** Sideslip angle beta in radians (positive = airflow from starboard) */
  sideslipRad: number;
  /** Dynamic pressure q_bar = 0.5 * atmo * v_rel^2 (simulation normalized) */
  dynamicPressure: number;
  /** True physical dynamic pressure q = 0.5 * rho_kg_m3 * v_rel^2 in kiloPascals (kPa) */
  dynamicPressureKpa: number;
  /** Local acoustic speed of sound a = sqrt(gamma * R_spec * T) in simulation m/s */
  speedOfSoundMs: number;
  /** True Mach number M = v_air / a(T) in planetary atmosphere */
  machNumber: number;
  /** Lift coefficient C_L(alpha) */
  liftCoeff: number;
  /** Total drag coefficient C_D(alpha, beta, Mach) */
  dragCoeff: number;
  /** Transonic/Supersonic wave drag component C_D_wave(Mach) */
  waveDragCoeff: number;
  /** World-space aerodynamic lift force vector (perpendicular to airflow in pitch plane) */
  liftForce: { x: number; y: number; z: number };
  /** World-space aerodynamic lateral side-force vector (perpendicular to airflow in yaw plane) */
  sideForce: { x: number; y: number; z: number };
  /** World-space aerodynamic drag force vector (opposing airflow) */
  dragForce: { x: number; y: number; z: number };
  /** Net world-space aerodynamic force (lift + side + drag) */
  netAeroForce: { x: number; y: number; z: number };
  /** Body-frame aerodynamic stability restoring angular velocity tendency (pitch, yaw, roll) */
  weathervaneAngularAccel: { pitch: number; yaw: number; roll: number };
  /** Physical aerodynamic torque from Center-of-Pressure offset r_cp x F_aero in body frame */
  aeroTorqueBody: { x: number; y: number; z: number };
  /** Unit vector in ship local body frame (+X right, +Y up, -Z forward) pointing into oncoming airflow */
  airflowDirBody: { x: number; y: number; z: number };
  /** Updated normalized HUD reentry heat (0..100) */
  reentryHeat: number;
  /** Per-structure thermal heating breakdown for 3D shader & mesh conformity */
  structuralHeat: StructuralThermalDistribution;
}

/**
 * Simulates 3D Airframe Aerodynamics & Sutton-Graves Convective Re-entry Heating:
 * - Angle of Attack (alpha) & Sideslip (beta) from 3D body-frame airflow projection
 * - Temperature- & gas-composition-dependent Speed of Sound: a(T) = a_0 * sqrt((T / 288) * (R_spec / R_Earth))
 * - Prandtl finite-wing lift slope C_L(alpha) with swept-delta Polhamus vortex lift & post-stall Newtonian regime
 * - Parasitic + Induced + Sears-Haack/Ackeret Transonic-Supersonic Wave Drag Divergence + 3D Crossflow Drag
 * - Lateral sideslip aerodynamic damping force F_side(beta) orthogonal to airflow
 * - Sutton-Graves stagnation heating: q_dot = K * sqrt(rho / R_n) * V^3
 * - Structure-specific thermal zoning across nose cap, swept wing leading edges, and ventral heat shield
 */
export function stepAirframeAerodynamics(
  input: AerodynamicsSimulationInput
): AerodynamicsSimulationResult {
  const profile = AIRFRAME_AERO_PROFILES[input.shipId ?? 'vanguard'] ?? AIRFRAME_AERO_PROFILES.vanguard;
  const dt = Math.max(0.0001, Math.min(0.1, input.dt));
  const atmo = Math.max(0, input.atmosphereFactor);

  const tempK = Math.max(45, input.ambientTempK ?? 288);
  const gasRatio = Math.max(0.45, Math.min(2.6, input.gasSpecificConstantRatio ?? 1.0));
  const gammaRatio = Math.max(0.85, Math.min(1.15, (input.adiabaticGamma ?? 1.4) / 1.4));
  // Speed of sound a = sqrt(gamma * R_spec * T), anchored at 110.0 m/s at 288K Earth N2/O2 reference
  const speedOfSoundMs = 110.0 * Math.sqrt((tempK / 288.0) * gasRatio * gammaRatio);

  const vx = input.relativeVelocity.x;
  const vy = input.relativeVelocity.y;
  const vz = input.relativeVelocity.z;
  const airspeed = Math.hypot(vx, vy, vz);

  if (atmo <= 0.0005 || airspeed < 0.5) {
    // Vacuum or stationary: cool down residual reentry heat
    const cooledHeat = Math.max(0, input.currentReentryHeat - dt * 26);
    const normCool = cooledHeat / 100;
    const defaultFlowBody = { x: 0, y: 0, z: -1 };
    return {
      aoaRad: 0,
      sideslipRad: 0,
      dynamicPressure: 0,
      dynamicPressureKpa: 0,
      speedOfSoundMs,
      machNumber: 0,
      liftCoeff: 0,
      dragCoeff: profile.parasiticDragCd0,
      waveDragCoeff: 0,
      liftForce: { x: 0, y: 0, z: 0 },
      sideForce: { x: 0, y: 0, z: 0 },
      dragForce: { x: 0, y: 0, z: 0 },
      netAeroForce: { x: 0, y: 0, z: 0 },
      weathervaneAngularAccel: { pitch: 0, yaw: 0, roll: 0 },
      aeroTorqueBody: { x: 0, y: 0, z: 0 },
      airflowDirBody: defaultFlowBody,
      reentryHeat: cooledHeat,
      structuralHeat: {
        overallIntensity: normCool,
        noseStagnationHeat: normCool * profile.thermalZoneWeights.nose,
        wingLeadingEdgeHeat: normCool * profile.thermalZoneWeights.wingLeadingEdge,
        ventralBellyHeat: normCool * profile.thermalZoneWeights.ventralBelly,
        dorsalTopHeat: normCool * 0.25,
        portFlankHeat: normCool * 0.35,
        starboardFlankHeat: normCool * 0.35,
        airflowDirBody: defaultFlowBody,
        heatFluxMwPerM2: 0,
      },
    };
  }

  // 1. Project relative airflow velocity onto ship body axes (Forward, Right, Up)
  const vFwd = vx * input.forward.x + vy * input.forward.y + vz * input.forward.z;
  const vRight = vx * input.right.x + vy * input.right.y + vz * input.right.z;
  const vUp = vx * input.up.x + vy * input.up.y + vz * input.up.z;

  // Angle of attack alpha: when ship pitches nose UP relative to forward velocity vector,
  // airflow meets the ventral belly from below (vUp < 0), so alpha = atan2(-vUp, vFwd)
  const aoaRad = Math.atan2(-vUp, Math.max(1.0, Math.abs(vFwd)));
  const sideslipRad = Math.atan2(vRight, Math.max(1.0, Math.abs(vFwd)));

  // 2. Dynamic Pressure & True Mach Number M = v_air / a(T)
  const machNumber = airspeed / Math.max(25.0, speedOfSoundMs);
  const dynamicPressure = 0.5 * atmo * airspeed * airspeed;
  const physicalDensityKgM3 = input.airDensityKgM3 ?? atmo * 1.225;
  const dynamicPressureKpa = Number(((0.5 * physicalDensityKgM3 * airspeed * airspeed) / 1000).toFixed(2));

  // Unit vector in ship local body coordinates (+X right, +Y up, -Z forward) pointing into the oncoming airflow!
  // When flying straight nose-first (vFwd > 0, vRight = 0, vUp = 0), airflowDirBody = (0, 0, -1).
  // When pitched nose UP (+AoA, vUp < 0), airflow strikes ventral belly (-Y) & nose (-Z), so airflowDirBody.y < 0!
  const invAir = 1 / airspeed;
  const airflowDirBody = {
    x: vRight * invAir,
    y: vUp * invAir,
    z: -vFwd * invAir,
  };

  // 3. Finite-Wing Lift Coefficient C_L(alpha) with swept-delta vortex lift & Prandtl-Glauert compressibility
  const ar = profile.aspectRatio;
  const sweepRad = (profile.wingSweepDeg * Math.PI) / 180;
  const cosSweep = Math.cos(sweepRad);
  // Subsonic Prandtl-Glauert / supersonic Ackeret compressibility factor on lift slope
  const normalMach = machNumber * cosSweep;
  const compressibilityLiftFactor =
    normalMach < 0.85
      ? 1 / Math.sqrt(Math.max(0.45, 1 - normalMach * normalMach * 0.65))
      : normalMach < 1.25
      ? 1.26
      : 1.26 / Math.pow(Math.max(1, normalMach - 0.25), 0.38);

  // Helmbold / Prandtl swept-wing lift curve slope per radian
  const baseLiftSlope = (2 * Math.PI * ar) / (2 + Math.sqrt(ar * ar * (1 + Math.tan(sweepRad) ** 2) + 4));
  const liftSlope = baseLiftSlope * compressibilityLiftFactor;
  const absAoa = Math.abs(aoaRad);
  const signAoa = aoaRad >= 0 ? 1 : -1;

  let liftCoeff = 0;
  if (absAoa <= profile.stallAngleRad) {
    // Sub-stall linear + Polhamus delta-wing vortex lift term
    const sinA = Math.sin(absAoa);
    const cosA = Math.cos(absAoa);
    liftCoeff =
      signAoa *
      Math.min(
        profile.maxLiftCoeff,
        liftSlope * sinA * cosA + 1.15 * sinA * sinA * cosA
      );
  } else {
    // Post-stall smooth drop-off into flat-plate Newtonian hypersonic lift (sin(2*alpha))
    const excess = absAoa - profile.stallAngleRad;
    const decay = Math.exp(-excess * 2.4);
    const newtonianLift = 0.85 * Math.sin(2 * absAoa);
    liftCoeff = signAoa * (profile.maxLiftCoeff * decay + newtonianLift * (1 - decay));
  }

  // 4. Total Drag Coefficient:
  //    C_D = C_D0 + C_D_induced + C_D_wave(Mach) + C_D_crossflow(alpha, beta)
  const inducedDrag =
    (liftCoeff * liftCoeff) / (Math.PI * profile.aspectRatio * profile.oswaldEfficiency);

  // Sears-Haack / Ackeret Transonic-Supersonic Wave Drag Divergence:
  // Sweep angle Lambda delays critical Mach: M_cr = 0.74 / sqrt(cos(Lambda))
  const criticalMach = 0.74 / Math.sqrt(Math.max(0.5, cosSweep));
  const peakWaveMach = criticalMach + 0.34;
  const wavePeakMagnitude = 0.044 * cosSweep * cosSweep;
  let waveDrag = 0;
  if (machNumber > criticalMach) {
    if (machNumber <= peakWaveMach) {
      // Steep transonic drag rise to sound-barrier peak
      const phase = ((machNumber - criticalMach) / Math.max(0.05, peakWaveMach - criticalMach)) * (Math.PI * 0.5);
      const s = Math.sin(phase);
      waveDrag = wavePeakMagnitude * s * s;
    } else {
      // Supersonic Ackeret wave-drag decay (~ 1 / (M^2 - 1)^0.38) toward hypersonic asymptote
      const superExcess = machNumber - peakWaveMach;
      waveDrag = wavePeakMagnitude * (0.42 + 0.58 / Math.pow(1 + 0.65 * superExcess * superExcess, 0.45));
    }
  }

  // Full 3D crossflow incidence drag (both Angle of Attack alpha AND Sideslip beta!)
  const sinAoa = Math.sin(absAoa);
  const sinBeta = Math.sin(Math.abs(sideslipRad));
  const totalCrossflowSinSq = Math.min(1.0, sinAoa * sinAoa + sinBeta * sinBeta * Math.cos(absAoa) * Math.cos(absAoa));
  const crossflowBellyDrag = 0.44 * totalCrossflowSinSq;

  const dragCoeff = profile.parasiticDragCd0 + inducedDrag + waveDrag + crossflowBellyDrag;

  // 5. World-Space Drag, Lift & Lateral Side-Force Vectors
  const invSpd = 1 / airspeed;
  const flowDirX = vx * invSpd;
  const flowDirY = vy * invSpd;
  const flowDirZ = vz * invSpd;

  // Calibrate effective aerodynamic reference area from ShipStats.dragArea + profile.planformArea
  // Combines high-speed quadratic form/wave drag with forward boundary-layer viscous air resistance
  const forwardFlowShare = Math.min(1.0, Math.abs(vFwd) * invSpd);
  const effectiveDragRefArea =
    (input.statDragArea * 0.24 + profile.planformArea * 0.14) *
    (1 + dragCoeff * 3.8 + forwardFlowShare * 1.15);
  const forwardFlowSq = forwardFlowShare * forwardFlowShare;
  const viscousAirResistance =
    atmo * airspeed * input.shipMass * 2.15 * forwardFlowSq * forwardFlowSq;
  const dragMag = dynamicPressure * effectiveDragRefArea + viscousAirResistance;

  const dragForce = {
    x: -flowDirX * dragMag,
    y: -flowDirY * dragMag,
    z: -flowDirZ * dragMag,
  };

  // Lift direction: perpendicular to airflow in the plane spanned by airflow and ship Up vector
  // L_dir = normalize(up - dot(up, flowDir) * flowDir)
  const upDotFlow =
    input.up.x * flowDirX + input.up.y * flowDirY + input.up.z * flowDirZ;
  let liftDirX = input.up.x - upDotFlow * flowDirX;
  let liftDirY = input.up.y - upDotFlow * flowDirY;
  let liftDirZ = input.up.z - upDotFlow * flowDirZ;
  const liftDirLen = Math.hypot(liftDirX, liftDirY, liftDirZ);
  if (liftDirLen > 1e-4) {
    liftDirX /= liftDirLen;
    liftDirY /= liftDirLen;
    liftDirZ /= liftDirLen;
  } else {
    liftDirX = input.up.x;
    liftDirY = input.up.y;
    liftDirZ = input.up.z;
  }

  // Forward flight factor so lift supports weight in horizontal atmospheric flight without inverting in reverse
  const forwardAlign = Math.max(0, vFwd * invSpd);
  const camberedLiftCoeff =
    liftCoeff + (absAoa < profile.stallAngleRad ? 0.11 * forwardAlign : 0);
  const verticalSinkDamp =
    vUp < 0 ? -atmo * vUp * input.shipMass * 0.95 * forwardAlign * forwardAlign : 0;
  const liftMag =
    dynamicPressure *
      profile.planformArea *
      0.55 *
      profile.liftAuthorityFactor *
      camberedLiftCoeff *
      forwardAlign +
    verticalSinkDamp * profile.liftAuthorityFactor;

  const liftForce = {
    x: liftDirX * liftMag,
    y: liftDirY * liftMag,
    z: liftDirZ * liftMag,
  };

  // Lateral aerodynamic side-force opposing sideslip (vertical tail fin + fuselage crossflow damping)
  // Eliminates sideways sliding in planetary atmospheres at both high and low speeds!
  const rightDotFlow =
    input.right.x * flowDirX + input.right.y * flowDirY + input.right.z * flowDirZ;
  let sideDirX = input.right.x - rightDotFlow * flowDirX;
  let sideDirY = input.right.y - rightDotFlow * flowDirY;
  let sideDirZ = input.right.z - rightDotFlow * flowDirZ;
  const sideDirLen = Math.hypot(sideDirX, sideDirY, sideDirZ);
  if (sideDirLen > 1e-4) {
    sideDirX /= sideDirLen;
    sideDirY /= sideDirLen;
    sideDirZ /= sideDirLen;
  } else {
    sideDirX = input.right.x;
    sideDirY = input.right.y;
    sideDirZ = input.right.z;
  }
  const sideCoeff = -2.25 * Math.sin(sideslipRad) * Math.cos(sideslipRad);
  const viscousLateralDamp = -atmo * vRight * input.shipMass * 2.85;
  const sideMag =
    dynamicPressure * profile.planformArea * 0.82 * sideCoeff + viscousLateralDamp;
  const sideForce = {
    x: sideDirX * sideMag,
    y: sideDirY * sideMag,
    z: sideDirZ * sideMag,
  };

  // 6. Aerodynamic Center-of-Pressure Stability Torque (tau = r_cp x F_aero) & Weathervane Alignment
  //    Center of pressure sits `centerOfPressureOffsetZ` behind CoM along +Z in ship local frame.
  const qNorm = Math.min(1.0, dynamicPressure / (260 * Math.max(8, input.shipMass)));
  const cpLever = profile.centerOfPressureOffsetZ;
  const stabilityRate = profile.weathervaneStability * qNorm * (0.7 + 0.28 * cpLever);
  const weathervaneAngularAccel = {
    pitch: -aoaRad * stabilityRate * 0.9,
    yaw: -sideslipRad * stabilityRate * 1.75,
    roll: -sideslipRad * stabilityRate * 0.55, // dihedral roll coupling
  };
  const aeroTorqueBody = {
    x: weathervaneAngularAccel.pitch * input.shipMass * cpLever,
    y: weathervaneAngularAccel.yaw * input.shipMass * cpLever,
    z: weathervaneAngularAccel.roll * input.shipMass * cpLever,
  };

  // 7. Sutton-Graves Convective Stagnation Heating Correlation:
  //    q_dot_s = K * sqrt(rho / R_n) * V^3
  //    Modulated by ambient temperature & gas chemistry so CO2/dense atmospheres heat faster than thin cold ones.
  const rhoNormalized = Math.min(2.5, atmo);
  const invSqrtRn = 1 / Math.sqrt(Math.max(0.18, profile.noseRadiusM));
  const entrySpeedExcess = Math.max(0, airspeed - 115);
  const vCubedNorm = Math.pow(entrySpeedExcess / 235, 3);
  const ambientTempHeatBias = Math.max(0.85, Math.min(1.38, Math.pow(tempK / 288, 0.25)));
  const heatFluxMwPerM2 = 1.74 * Math.sqrt(rhoNormalized) * invSqrtRn * vCubedNorm * ambientTempHeatBias;

  const targetHeatPct = Math.min(
    100,
    Math.sqrt(rhoNormalized) *
      invSqrtRn *
      Math.pow(entrySpeedExcess / 195, 2.25) *
      72 *
      ambientTempHeatBias
  );
  const heatResponseRate = targetHeatPct > input.currentReentryHeat ? 5.2 : 2.6;
  const reentryHeat = Math.max(
    0,
    Math.min(
      100,
      input.currentReentryHeat +
        (targetHeatPct - input.currentReentryHeat) * Math.min(1, dt * heatResponseRate)
    )
  );

  // 8. Orientation-Aware 6-Surface Thermal Distribution from Actual Airflow Vector in Ship Body Frame
  const normHeat = reentryHeat / 100;
  const noseIncidence = Math.max(0, -airflowDirBody.z); // 1 when nose-first
  const ventralIncidence = Math.max(0, -airflowDirBody.y); // >0 when positive AoA exposes belly
  const dorsalIncidence = Math.max(0, airflowDirBody.y); // >0 when negative AoA exposes top
  const starboardIncidence = Math.max(0, airflowDirBody.x);
  const portIncidence = Math.max(0, -airflowDirBody.x);

  const positiveAoaFactor = Math.max(0, Math.min(0.65, aoaRad));
  const noseStagnationHeat = Math.min(
    1.35,
    normHeat *
      profile.thermalZoneWeights.nose *
      (0.35 + 0.72 * noseIncidence) *
      (1.05 - positiveAoaFactor * 0.18)
  );
  const wingLeadingEdgeHeat = Math.min(
    1.35,
    normHeat *
      profile.thermalZoneWeights.wingLeadingEdge *
      (0.42 + 0.58 * noseIncidence + Math.abs(aoaRad) * 0.35 + Math.abs(sideslipRad) * 0.28)
  );
  const ventralBellyHeat = Math.min(
    1.35,
    normHeat *
      profile.thermalZoneWeights.ventralBelly *
      (0.55 + ventralIncidence * 0.95 + positiveAoaFactor * 0.65)
  );
  const dorsalTopHeat = Math.min(
    1.35,
    normHeat * (0.18 + dorsalIncidence * 1.05)
  );
  const portFlankHeat = Math.min(
    1.35,
    normHeat * (0.25 + portIncidence * 0.95)
  );
  const starboardFlankHeat = Math.min(
    1.35,
    normHeat * (0.25 + starboardIncidence * 0.95)
  );

  return {
    aoaRad,
    sideslipRad,
    dynamicPressure,
    dynamicPressureKpa,
    speedOfSoundMs,
    machNumber,
    liftCoeff,
    dragCoeff,
    waveDragCoeff: waveDrag,
    liftForce,
    sideForce,
    dragForce,
    netAeroForce: {
      x: dragForce.x + liftForce.x + sideForce.x,
      y: dragForce.y + liftForce.y + sideForce.y,
      z: dragForce.z + liftForce.z + sideForce.z,
    },
    weathervaneAngularAccel,
    aeroTorqueBody,
    airflowDirBody,
    reentryHeat,
    structuralHeat: {
      overallIntensity: normHeat,
      noseStagnationHeat,
      wingLeadingEdgeHeat,
      ventralBellyHeat,
      dorsalTopHeat,
      portFlankHeat,
      starboardFlankHeat,
      airflowDirBody,
      heatFluxMwPerM2,
    },
  };
}
