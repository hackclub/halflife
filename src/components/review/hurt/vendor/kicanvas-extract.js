/*
 * KiCanvas's file readers and stroke font, bundled from FART (hackclub/fart, src/hurt/kicanvas/extract.ts at bcc34bc, 2026-12-22)
 * with the esbuild settings of its vite.config.ts `kicanvas` plugin. Next has no equivalent of that plugin, so Half Life keeps
 * the built output here. Do not edit by hand: change FART's source and rebuild. Licence: kicanvas.LICENSE.md.
 */
var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/hurt/kicanvas/base/color.ts
var Color = class _Color {
  constructor(r, g, b, a = 1) {
    this.r = r;
    this.g = g;
    this.b = b;
    this.a = a;
  }
  static {
    __name(this, "Color");
  }
  copy() {
    return new _Color(this.r, this.g, this.b, this.a);
  }
  static get transparent_black() {
    return new _Color(0, 0, 0, 0);
  }
  static get black() {
    return new _Color(0, 0, 0, 1);
  }
  static get white() {
    return new _Color(1, 1, 1, 1);
  }
  static from_css(str) {
    let r, g, b, a;
    if (str[0] == "#") {
      str = str.slice(1);
      if (str.length == 3) {
        str = `${str[0]}${str[0]}${str[1]}${str[1]}${str[2]}${str[2]}`;
      }
      if (str.length == 6) {
        str = `${str}FF`;
      }
      [r, g, b, a] = [
        parseInt(str.slice(0, 2), 16) / 255,
        parseInt(str.slice(2, 4), 16) / 255,
        parseInt(str.slice(4, 6), 16) / 255,
        parseInt(str.slice(6, 8), 16) / 255
      ];
    } else if (str.startsWith("rgb")) {
      if (!str.startsWith("rgba")) {
        str = `rgba(${str.slice(4, -1)}, 1)`;
      }
      str = str.trim().slice(5, -1);
      const parts = str.split(",");
      if (parts.length != 4) {
        throw new Error(`Invalid color ${str}`);
      }
      [r, g, b, a] = [
        parseFloat(parts[0]) / 255,
        parseFloat(parts[1]) / 255,
        parseFloat(parts[2]) / 255,
        parseFloat(parts[3])
      ];
    } else {
      throw new Error(`Unable to parse CSS color string ${str}`);
    }
    return new _Color(r, g, b, a);
  }
  to_css() {
    return `rgba(${this.r_255}, ${this.g_255}, ${this.b_255}, ${this.a})`;
  }
  to_array() {
    return [this.r, this.g, this.b, this.a];
  }
  get r_255() {
    return Math.round(this.r * 255);
  }
  set r_255(v) {
    this.r = v / 255;
  }
  get g_255() {
    return Math.round(this.g * 255);
  }
  set g_255(v) {
    this.g = v / 255;
  }
  get b_255() {
    return Math.round(this.b * 255);
  }
  set b_255(v) {
    this.b = v / 255;
  }
  get is_transparent_black() {
    return this.r == 0 && this.g == 0 && this.b == 0 && this.a == 0;
  }
  with_alpha(a) {
    const c = this.copy();
    c.a = a;
    return c;
  }
  desaturate() {
    if (this.r == this.g && this.r == this.b) {
      return this;
    }
    const [h, _, l] = rgb_to_hsl(this.r, this.g, this.b);
    return new _Color(...hsl_to_rgb(h, 0, l));
  }
  mix(other, amount) {
    return new _Color(
      other.r * (1 - amount) + this.r * amount,
      other.g * (1 - amount) + this.g * amount,
      other.b * (1 - amount) + this.b * amount,
      this.a
    );
  }
};
function rgb_to_hsl(r, g, b) {
  const max = Math.max(...[r, g, b]);
  const min = Math.min(...[r, g, b]);
  const l = (min + max) / 2;
  const d = max - min;
  let [h, s] = [NaN, 0];
  if (d !== 0) {
    s = l === 0 || l === 1 ? 0 : (max - l) / Math.min(l, 1 - l);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
    }
    h = h * 60;
  }
  return [h, s * 100, l * 100];
}
__name(rgb_to_hsl, "rgb_to_hsl");
function hsl_to_rgb(h, s, l) {
  h = h % 360;
  if (h < 0) {
    h += 360;
  }
  s /= 100;
  l /= 100;
  function f(n) {
    const k = (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  }
  __name(f, "f");
  return [f(0), f(8), f(4)];
}
__name(hsl_to_rgb, "hsl_to_rgb");

// src/hurt/kicanvas/base/types.ts
function is_string(value) {
  return typeof value === "string";
}
__name(is_string, "is_string");
function is_number(value) {
  return typeof value === "number" && !isNaN(value);
}
__name(is_number, "is_number");
function is_iterable(value) {
  return Array.isArray(value) || typeof value?.[Symbol.iterator] === "function";
}
__name(is_iterable, "is_iterable");
function is_array(value) {
  return Array.isArray(value);
}
__name(is_array, "is_array");
function is_object(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof RegExp) && !(value instanceof Date);
}
__name(is_object, "is_object");

// src/hurt/kicanvas/base/math/matrix3.ts
var Matrix3 = class _Matrix3 {
  static {
    __name(this, "Matrix3");
  }
  /**
   * Create a new Matrix
   * @param elements the 9 matrix elements
   */
  constructor(elements) {
    if (elements.length != 9) {
      throw new Error(`Matrix3 requires 9 elements, got ${elements}`);
    }
    this.elements = new Float32Array(elements);
  }
  /**
   * Create a Matrix3 from a DOMMatrix
   */
  static from_DOMMatrix(m) {
    return new _Matrix3([
      m.m11,
      m.m12,
      m.m14,
      m.m21,
      m.m22,
      m.m24,
      m.m41,
      m.m42,
      m.m44
    ]);
  }
  /**
   * Create a DOMMatrix from this Matrix3
   */
  to_DOMMatrix() {
    const e = this.elements;
    return new DOMMatrix([
      e[0],
      e[3],
      e[1],
      e[4],
      e[6],
      e[7]
    ]);
  }
  /**
   * Create a 4x4 DOMMatrix from this Matrix3
   */
  to_4x4_DOMMatrix() {
    const e = this.elements;
    return new DOMMatrix([
      e[0],
      e[1],
      0,
      e[2],
      e[3],
      e[4],
      0,
      e[5],
      0,
      0,
      1,
      0,
      e[6],
      e[7],
      0,
      1
    ]);
  }
  /**
   * @returns a new identity matrix
   */
  static identity() {
    return new _Matrix3([
      1,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      1
    ]);
  }
  /**
   * @returns a new matrix representing a 2D orthographic projection
   */
  static orthographic(width, height) {
    return new _Matrix3([
      2 / width,
      0,
      0,
      0,
      -2 / height,
      0,
      -1,
      1,
      1
    ]);
  }
  /**
   * @returns a copy of this matrix
   */
  copy() {
    return new _Matrix3(this.elements);
  }
  /**
   * Update this matrix's elements
   */
  set(elements) {
    if (elements.length != 9) {
      throw new Error(`Matrix3 requires 9 elements, got ${elements}`);
    }
    this.elements.set(elements);
  }
  /**
   * Transform a vector by multiplying it with this matrix.
   * @returns A new Vec2
   */
  transform(vec) {
    const x1 = this.elements[0 * 3 + 0];
    const x2 = this.elements[0 * 3 + 1];
    const y1 = this.elements[1 * 3 + 0];
    const y2 = this.elements[1 * 3 + 1];
    const z1 = this.elements[2 * 3 + 0];
    const z2 = this.elements[2 * 3 + 1];
    const px = vec.x;
    const py = vec.y;
    const x = px * x1 + py * y1 + z1;
    const y = px * x2 + py * y2 + z2;
    return new Vec2(x, y);
  }
  /**
   * Transforms a list of vectors
   * @yields new transformed vectors
   */
  *transform_all(vecs) {
    for (const vec of vecs) {
      yield this.transform(vec);
    }
  }
  /**
   * Transforms a list of vectors by a given matrix, which may be null.
   */
  static transform_all(mat, vecs) {
    if (!mat) {
      return vecs;
    }
    return Array.from(mat.transform_all(vecs));
  }
  /**
   * Multiply this matrix by another and store the result
   * in this matrix.
   * @returns this matrix
   */
  multiply_self(b) {
    const a00 = this.elements[0 * 3 + 0];
    const a01 = this.elements[0 * 3 + 1];
    const a02 = this.elements[0 * 3 + 2];
    const a10 = this.elements[1 * 3 + 0];
    const a11 = this.elements[1 * 3 + 1];
    const a12 = this.elements[1 * 3 + 2];
    const a20 = this.elements[2 * 3 + 0];
    const a21 = this.elements[2 * 3 + 1];
    const a22 = this.elements[2 * 3 + 2];
    const b00 = b.elements[0 * 3 + 0];
    const b01 = b.elements[0 * 3 + 1];
    const b02 = b.elements[0 * 3 + 2];
    const b10 = b.elements[1 * 3 + 0];
    const b11 = b.elements[1 * 3 + 1];
    const b12 = b.elements[1 * 3 + 2];
    const b20 = b.elements[2 * 3 + 0];
    const b21 = b.elements[2 * 3 + 1];
    const b22 = b.elements[2 * 3 + 2];
    this.elements[0] = b00 * a00 + b01 * a10 + b02 * a20;
    this.elements[1] = b00 * a01 + b01 * a11 + b02 * a21;
    this.elements[2] = b00 * a02 + b01 * a12 + b02 * a22;
    this.elements[3] = b10 * a00 + b11 * a10 + b12 * a20;
    this.elements[4] = b10 * a01 + b11 * a11 + b12 * a21;
    this.elements[5] = b10 * a02 + b11 * a12 + b12 * a22;
    this.elements[6] = b20 * a00 + b21 * a10 + b22 * a20;
    this.elements[7] = b20 * a01 + b21 * a11 + b22 * a21;
    this.elements[8] = b20 * a02 + b21 * a12 + b22 * a22;
    return this;
  }
  /**
   * Create a new matrix by multiplying this matrix with another
   * @returns a new matrix
   */
  multiply(b) {
    return this.copy().multiply_self(b);
  }
  /**
   * @returns A new matrix that is the inverse of this matrix
   */
  inverse() {
    const a00 = this.elements[0 * 3 + 0];
    const a01 = this.elements[0 * 3 + 1];
    const a02 = this.elements[0 * 3 + 2];
    const a10 = this.elements[1 * 3 + 0];
    const a11 = this.elements[1 * 3 + 1];
    const a12 = this.elements[1 * 3 + 2];
    const a20 = this.elements[2 * 3 + 0];
    const a21 = this.elements[2 * 3 + 1];
    const a22 = this.elements[2 * 3 + 2];
    const b01 = a22 * a11 - a12 * a21;
    const b11 = -a22 * a10 + a12 * a20;
    const b21 = a21 * a10 - a11 * a20;
    const det = a00 * b01 + a01 * b11 + a02 * b21;
    const inv_det = 1 / det;
    return new _Matrix3([
      b01 * inv_det,
      (-a22 * a01 + a02 * a21) * inv_det,
      (a12 * a01 - a02 * a11) * inv_det,
      b11 * inv_det,
      (a22 * a00 - a02 * a20) * inv_det,
      (-a12 * a00 + a02 * a10) * inv_det,
      b21 * inv_det,
      (-a21 * a00 + a01 * a20) * inv_det,
      (a11 * a00 - a01 * a10) * inv_det
    ]);
  }
  /**
   * @returns A new matrix representing a 2D translation
   */
  static translation(x, y) {
    return new _Matrix3([
      1,
      0,
      0,
      0,
      1,
      0,
      x,
      y,
      1
    ]);
  }
  /**
   * Translate this matrix by the given amounts
   * @returns this matrix
   */
  translate_self(x, y) {
    return this.multiply_self(_Matrix3.translation(x, y));
  }
  /**
   * Creates a new matrix representing this matrix translated by the given amount
   * @returns a new matrix
   */
  translate(x, y) {
    return this.copy().translate_self(x, y);
  }
  /**
   * @returns {Matrix3} A new matrix representing a 2D scale
   */
  static scaling(x, y) {
    return new _Matrix3([
      x,
      0,
      0,
      0,
      y,
      0,
      0,
      0,
      1
    ]);
  }
  /**
   * Scale this matrix by the given amounts
   * @returns this matrix
   */
  scale_self(x, y) {
    return this.multiply_self(_Matrix3.scaling(x, y));
  }
  /**
   * Creates a new matrix representing this matrix scaled by the given amount
   * @returns a new matrix
   */
  scale(x, y) {
    return this.copy().scale_self(x, y);
  }
  /**
   * @returns A new matrix representing a 2D rotation
   */
  static rotation(angle) {
    const theta = new Angle(angle).radians;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    return new _Matrix3([
      cos,
      -sin,
      0,
      sin,
      cos,
      0,
      0,
      0,
      1
    ]);
  }
  /**
   * Rotate this matrix by the given angle
   * @returns this matrix
   */
  rotate_self(angle) {
    return this.multiply_self(_Matrix3.rotation(angle));
  }
  /**
   * Creates a new matrix representing this matrix rotated by the given angle
   * @returns a new matrix
   */
  rotate(angle) {
    return this.copy().rotate_self(angle);
  }
  /**
   * Returns the total translation (relative to identity) applied via this matrix.
   */
  get absolute_translation() {
    return this.transform(new Vec2(0, 0));
  }
  /**
   * Retruns the total rotation (relative to identity) applied via this matrix.
   */
  get absolute_rotation() {
    const p0 = this.transform(new Vec2(0, 0));
    const p1 = this.transform(new Vec2(1, 0));
    const pn = p1.sub(p0);
    return pn.angle.normalize();
  }
};

// src/hurt/kicanvas/base/math/vec2.ts
var Vec2 = class _Vec2 {
  static {
    __name(this, "Vec2");
  }
  /**
   * Create a Vec2
   */
  constructor(x = 0, y) {
    this.set(x, y);
  }
  /**
   * Copy this vector
   */
  copy() {
    return new _Vec2(...this);
  }
  /**
   * Update this vector's values
   */
  set(x, y) {
    let x_prime = null;
    if (is_number(x) && is_number(y)) {
      x_prime = x;
    } else if (x instanceof _Vec2) {
      x_prime = x.x;
      y = x.y;
    } else if (x instanceof Array) {
      x_prime = x[0];
      y = x[1];
    } else if (x instanceof Object && Object.hasOwn(x, "x")) {
      x_prime = x.x;
      y = x.y;
    } else if (x == 0 && y == void 0) {
      x_prime = 0;
      y = 0;
    }
    if (x_prime == null || y == void 0) {
      throw new Error(`Invalid parameters x: ${x}, y: ${y}.`);
    }
    this.x = x_prime;
    this.y = y;
  }
  /** Iterate through [x, y] */
  *[Symbol.iterator]() {
    yield this.x;
    yield this.y;
  }
  get magnitude() {
    return Math.sqrt(this.x ** 2 + this.y ** 2);
  }
  get squared_magnitude() {
    return this.x ** 2 + this.y ** 2;
  }
  /**
   * @returns the perpendicular normal of this vector
   */
  get normal() {
    return new _Vec2(-this.y, this.x);
  }
  /**
   * @returns the direction (angle) of this vector
   */
  get angle() {
    return new Angle(Math.atan2(this.y, this.x));
  }
  /**
   * KiCad has to be weird about this, ofc.
   */
  get kicad_angle() {
    if (this.x == 0 && this.y == 0) {
      return new Angle(0);
    } else if (this.y == 0) {
      if (this.x >= 0) {
        return new Angle(0);
      } else {
        return Angle.from_degrees(-180);
      }
    } else if (this.x == 0) {
      if (this.y >= 0) {
        return Angle.from_degrees(90);
      } else {
        return Angle.from_degrees(-90);
      }
    } else if (this.x == this.y) {
      if (this.x >= 0) {
        return Angle.from_degrees(45);
      } else {
        return Angle.from_degrees(-135);
      }
    } else if (this.x == -this.y) {
      if (this.x >= 0) {
        return Angle.from_degrees(-45);
      } else {
        return Angle.from_degrees(135);
      }
    } else {
      return this.angle;
    }
  }
  /**
   * @returns A new unit vector in the same direction as this vector
   */
  normalize() {
    if (this.x == 0 && this.y == 0) {
      return new _Vec2(0, 0);
    }
    const l = this.magnitude;
    const x = this.x /= l;
    const y = this.y /= l;
    return new _Vec2(x, y);
  }
  equals(b) {
    return this.x == b?.x && this.y == b?.y;
  }
  add(b) {
    return new _Vec2(this.x + b.x, this.y + b.y);
  }
  sub(b) {
    return new _Vec2(this.x - b.x, this.y - b.y);
  }
  scale(b) {
    return new _Vec2(this.x * b.x, this.y * b.y);
  }
  rotate(angle) {
    const m = Matrix3.rotation(angle);
    return m.transform(this);
  }
  multiply(s) {
    if (is_number(s)) {
      return new _Vec2(this.x * s, this.y * s);
    } else {
      return new _Vec2(this.x * s.x, this.y * s.y);
    }
  }
  resize(len) {
    return this.normalize().multiply(len);
  }
  cross(b) {
    return this.x * b.y - this.y * b.x;
  }
  static segment_intersect(a1, b1, a2, b2) {
    const ray_1 = b1.sub(a1);
    const ray_2 = b2.sub(a2);
    const delta = a2.sub(a1);
    const d = ray_2.cross(ray_1);
    const t1 = ray_2.cross(delta);
    const t2 = ray_1.cross(delta);
    if (d == 0) {
      return null;
    }
    if (d > 0 && (t2 < 0 || t2 > d || t1 < 0 || t1 > d)) {
      return null;
    }
    if (d < 0 && (t2 < d || t1 < d || t1 > 0 || t2 > 0)) {
      return null;
    }
    return new _Vec2(a2.x + t2 / d * ray_2.x, a2.y + t2 / d * ray_2.y);
  }
};

// src/hurt/kicanvas/base/math/angle.ts
var Angle = class _Angle {
  static {
    __name(this, "Angle");
  }
  #theta_rad;
  #theta_deg;
  /**
   * Convert radians to degrees
   */
  static rad_to_deg(radians) {
    return radians / Math.PI * 180;
  }
  /**
   * Convert degrees to radians
   */
  static deg_to_rad(degrees) {
    return degrees / 180 * Math.PI;
  }
  /** Round degrees to two decimal places
   *
   * A lot of math involving angles is done with degrees to two decimal places
   * instead of radians to match KiCad's behavior and to avoid floating point
   * nonsense.
   */
  static round(degrees) {
    return Math.round((degrees + Number.EPSILON) * 100) / 100;
  }
  /**
   * Create an Angle
   */
  constructor(radians) {
    if (radians instanceof _Angle) {
      return radians;
    }
    this.radians = radians;
  }
  copy() {
    return new _Angle(this.radians);
  }
  get radians() {
    return this.#theta_rad;
  }
  set radians(v) {
    this.#theta_rad = v;
    this.#theta_deg = _Angle.round(_Angle.rad_to_deg(v));
  }
  get degrees() {
    return this.#theta_deg;
  }
  set degrees(v) {
    this.#theta_deg = v;
    this.#theta_rad = _Angle.deg_to_rad(v);
  }
  static from_degrees(v) {
    return new _Angle(_Angle.deg_to_rad(v));
  }
  /**
   * Returns a new Angle representing the sum of this angle and the given angle.
   */
  add(other) {
    const sum = this.radians + new _Angle(other).radians;
    return new _Angle(sum);
  }
  /**
   * Returns a new Angle representing the difference between this angle and the given angle.
   */
  sub(other) {
    const diff = this.radians - new _Angle(other).radians;
    return new _Angle(diff);
  }
  /**
   * @returns a new Angle constrained to 0 to 360 degrees.
   */
  normalize() {
    let deg = _Angle.round(this.degrees);
    while (deg < 0) {
      deg += 360;
    }
    while (deg >= 360) {
      deg -= 360;
    }
    return _Angle.from_degrees(deg);
  }
  /**
   * @returns a new Angle constrained to -180 to 180 degrees.
   */
  normalize180() {
    let deg = _Angle.round(this.degrees);
    while (deg <= -180) {
      deg += 360;
    }
    while (deg > 180) {
      deg -= 360;
    }
    return _Angle.from_degrees(deg);
  }
  /**
   * @returns a new Angle constrained to -360 to +360 degrees.
   */
  normalize720() {
    let deg = _Angle.round(this.degrees);
    while (deg < -360) {
      deg += 360;
    }
    while (deg >= 360) {
      deg -= 360;
    }
    return _Angle.from_degrees(deg);
  }
  /**
   * @returns a new Angle that's reflected in the other direction, for
   * example, 90 degrees ends up being -90 or 270 degrees (when normalized).
   */
  negative() {
    return new _Angle(-this.radians);
  }
  get is_vertical() {
    return this.degrees == 90 || this.degrees == 270;
  }
  get is_horizontal() {
    return this.degrees == 0 || this.degrees == 180;
  }
  rotate_point(point, origin = new Vec2(0, 0)) {
    let x = point.x - origin.x;
    let y = point.y - origin.y;
    const angle = this.normalize();
    if (angle.degrees == 0) {
    } else if (angle.degrees == 90) {
      [x, y] = [y, -x];
    } else if (angle.degrees == 180) {
      [x, y] = [-x, -y];
    } else if (angle.degrees == 270) {
      [x, y] = [-y, x];
    } else {
      const sina = Math.sin(angle.radians);
      const cosa = Math.cos(angle.radians);
      const [x0, y0] = [x, y];
      x = y0 * sina + x0 * cosa;
      y = y0 * cosa - x0 * sina;
    }
    x += origin.x;
    y += origin.y;
    return new Vec2(x, y);
  }
};

// src/hurt/kicanvas/base/math/bbox.ts
var BBox = class _BBox {
  /**
   * Create a bounding box
   */
  constructor(x = 0, y = 0, w = 0, h = 0, context) {
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
    this.context = context;
    if (this.w < 0) {
      this.w *= -1;
      this.x -= this.w;
    }
    if (this.h < 0) {
      this.h *= -1;
      this.y -= this.h;
    }
  }
  static {
    __name(this, "BBox");
  }
  copy() {
    return new _BBox(this.x, this.y, this.w, this.h, this.context);
  }
  /**
   * Create a BBox given the top left and bottom right corners
   */
  static from_corners(x1, y1, x2, y2, context) {
    if (x2 < x1) {
      [x1, x2] = [x2, x1];
    }
    if (y2 < y1) {
      [y1, y2] = [y2, y1];
    }
    return new _BBox(x1, y1, x2 - x1, y2 - y1, context);
  }
  /**
   * Create a BBox that contains all the given points
   */
  static from_points(points, context) {
    if (points.length == 0) {
      return new _BBox(0, 0, 0, 0);
    }
    const first_pt = points[0];
    const start = first_pt.copy();
    const end = first_pt.copy();
    for (const p of points) {
      start.x = Math.min(start.x, p.x);
      start.y = Math.min(start.y, p.y);
      end.x = Math.max(end.x, p.x);
      end.y = Math.max(end.y, p.y);
    }
    return _BBox.from_corners(start.x, start.y, end.x, end.y, context);
  }
  /**
   * Combine two or more BBoxes into a new BBox that contains both
   */
  static combine(boxes, context) {
    let min_x = Number.POSITIVE_INFINITY;
    let min_y = Number.POSITIVE_INFINITY;
    let max_x = Number.NEGATIVE_INFINITY;
    let max_y = Number.NEGATIVE_INFINITY;
    for (const box of boxes) {
      if (!box.valid) {
        continue;
      }
      min_x = Math.min(min_x, box.x);
      min_y = Math.min(min_y, box.y);
      max_x = Math.max(max_x, box.x2);
      max_y = Math.max(max_y, box.y2);
    }
    if (min_x == Number.POSITIVE_INFINITY || min_y == Number.POSITIVE_INFINITY || max_x == Number.NEGATIVE_INFINITY || max_y == Number.NEGATIVE_INFINITY) {
      return new _BBox(0, 0, 0, 0, context);
    }
    return _BBox.from_corners(min_x, min_y, max_x, max_y, context);
  }
  /**
   * @returns true if the BBox has a non-zero area
   */
  get valid() {
    return (this.w !== 0 || this.h !== 0) && this.w !== void 0 && this.h !== void 0;
  }
  get start() {
    return new Vec2(this.x, this.y);
  }
  set start(v) {
    this.x = v.x;
    this.y = v.y;
  }
  get end() {
    return new Vec2(this.x + this.w, this.y + this.h);
  }
  set end(v) {
    this.x2 = v.x;
    this.y2 = v.y;
  }
  get top_left() {
    return this.start;
  }
  get top_right() {
    return new Vec2(this.x + this.w, this.y);
  }
  get bottom_left() {
    return new Vec2(this.x, this.y + this.h);
  }
  get bottom_right() {
    return this.end;
  }
  get x2() {
    return this.x + this.w;
  }
  set x2(v) {
    this.w = v - this.x;
    if (this.w < 0) {
      this.w *= -1;
      this.x -= this.w;
    }
  }
  get y2() {
    return this.y + this.h;
  }
  set y2(v) {
    this.h = v - this.y;
    if (this.h < 0) {
      this.h *= -1;
      this.y -= this.h;
    }
  }
  get center() {
    return new Vec2(this.x + this.w / 2, this.y + this.h / 2);
  }
  /**
   * @returns A new BBox transformed by the given matrix.
   */
  transform(mat) {
    const start = mat.transform(this.start);
    const end = mat.transform(this.end);
    return _BBox.from_corners(start.x, start.y, end.x, end.y, this.context);
  }
  /**
   * @returns A new BBox with the size uniformly modified from the center
   */
  grow(dx, dy) {
    dy ??= dx;
    return new _BBox(
      this.x - dx,
      this.y - dy,
      this.w + dx * 2,
      this.h + dy * 2,
      this.context
    );
  }
  scale(s) {
    return _BBox.from_points(
      [this.start.multiply(s), this.end.multiply(s)],
      this.context
    );
  }
  /**
   * @returns a BBox flipped around the X axis (mirrored Y)
   */
  mirror_vertical() {
    return new _BBox(this.x, -this.y, this.w, -this.h);
  }
  /** returns true if this box contains the other */
  contains(other) {
    return this.contains_point(other.start) && this.contains_point(other.end);
  }
  /**
   * @returns true if the point is within the bounding box.
   */
  contains_point(v) {
    return v.x >= this.x && v.x <= this.x2 && v.y >= this.y && v.y <= this.y2;
  }
  /**
   * @returns A new Vec2 constrained within this bounding box
   */
  constrain_point(v) {
    const x = Math.min(Math.max(v.x, this.x), this.x2);
    const y = Math.min(Math.max(v.y, this.y), this.y2);
    return new Vec2(x, y);
  }
  intersect_segment(a, b) {
    if (this.contains_point(a)) {
      return null;
    }
    const left = [this.top_left, this.bottom_left];
    const right = [this.top_right, this.bottom_right];
    const top = [this.top_left, this.top_right];
    const bottom = [this.bottom_left, this.bottom_right];
    const start = a;
    const end = b;
    for (const seg of [left, right, top, bottom]) {
      const intersection = Vec2.segment_intersect(a, b, ...seg);
      if (!intersection) {
        continue;
      }
      if (intersection.sub(start).squared_magnitude < end.sub(start).squared_magnitude) {
        end.set(intersection);
      }
    }
    if (start.equals(end)) {
      return null;
    }
    return end;
  }
};

// src/hurt/kicanvas/base/math/arc.ts
var Arc = class _Arc {
  /**
   * Create a new Arc
   */
  constructor(center, radius, start_angle, end_angle, width, direction = "clockwise") {
    this.center = center;
    this.radius = radius;
    this.start_angle = start_angle;
    this.end_angle = end_angle;
    this.width = width;
    this.direction = direction;
  }
  static {
    __name(this, "Arc");
  }
  /**
   * Create an Arc given three points on a circle
   */
  static from_three_points(start, mid, end, width = 1) {
    const u = 1e6;
    const center = arc_center_from_three_points(
      new Vec2(start.x * u, start.y * u),
      new Vec2(mid.x * u, mid.y * u),
      new Vec2(end.x * u, end.y * u)
    );
    center.x /= u;
    center.y /= u;
    const radius = center.sub(mid).magnitude;
    const start_angle = start.sub(center).angle;
    const mid_angle = mid.sub(center).angle;
    const end_angle = end.sub(center).angle;
    let arc_angle;
    const start_to_mid = mid_angle.sub(start_angle).normalize();
    const start_to_end = end_angle.sub(start_angle).normalize();
    if (start_to_mid.degrees < start_to_end.degrees) {
      arc_angle = start_to_end;
    } else {
      arc_angle = Angle.from_degrees(360).sub(start_to_end);
    }
    let arc_start;
    let direction;
    const mid_to_start = mid.sub(start);
    const end_to_mid = end.sub(mid);
    if (mid_to_start.cross(end_to_mid) < 0) {
      arc_start = end_angle.normalize();
      direction = "counter-clockwise";
    } else {
      arc_start = start_angle.normalize();
      direction = "clockwise";
    }
    const arc_end = arc_start.add(arc_angle);
    return new _Arc(center, radius, arc_start, arc_end, width, direction);
  }
  static from_center_start_end(center, start, end, width) {
    const radius = start.sub(center).magnitude;
    const start_radial = start.sub(center);
    const end_radial = end.sub(center);
    let start_angle = start_radial.kicad_angle;
    let end_angle = end_radial.kicad_angle;
    if (end_angle.degrees == start_angle.degrees) {
      end_angle.degrees = start_angle.degrees + 360;
    }
    if (start_angle.degrees > end_angle.degrees) {
      if (end_angle.degrees < 0) {
        end_angle = end_angle.normalize();
      } else {
        start_angle = start_angle.normalize().sub(Angle.from_degrees(-360));
      }
    }
    return new _Arc(center, radius, start_angle, end_angle, width);
  }
  get start_radial() {
    return this.start_angle.rotate_point(new Vec2(this.radius, 0));
  }
  get start_point() {
    return this.center.add(this.start_radial);
  }
  get end_radial() {
    return this.end_angle.rotate_point(new Vec2(this.radius, 0));
  }
  get end_point() {
    return this.center.add(this.end_radial);
  }
  get mid_angle() {
    return new Angle(
      (this.start_angle.radians + this.end_angle.radians) / 2
    );
  }
  get mid_radial() {
    return this.mid_angle.rotate_point(new Vec2(this.radius, 0));
  }
  get mid_point() {
    return this.center.add(this.mid_radial);
  }
  get arc_angle() {
    return this.end_angle.sub(this.start_angle);
  }
  /**
   * Approximate the Arc using a polyline
   */
  to_polyline() {
    const points = [];
    let start = this.start_angle.radians;
    let end = this.end_angle.radians;
    if (start > end) {
      [end, start] = [start, end];
    }
    for (let theta = start; theta < end; theta += Math.PI / 32) {
      points.push(
        new Vec2(
          this.center.x + Math.cos(theta) * this.radius,
          this.center.y + Math.sin(theta) * this.radius
        )
      );
    }
    let last_angle;
    if (this.direction === "counter-clockwise") {
      points.reverse();
      last_angle = start;
    } else {
      last_angle = end;
    }
    const last_point = new Vec2(
      this.center.x + Math.cos(last_angle) * this.radius,
      this.center.y + Math.sin(last_angle) * this.radius
    );
    if (!last_point.equals(points[points.length - 1])) {
      points.push(last_point);
    }
    return points;
  }
  /**
   * Same as to_polyline, but includes the arc center
   */
  to_polygon() {
    const points = this.to_polyline();
    points.push(this.center);
    return points;
  }
  /**
   * Get a bounding box that encloses the entire arc.
   */
  get bbox() {
    const points = [this.start_point, this.mid_point, this.end_point];
    if (this.start_angle.degrees < 0 && this.end_angle.degrees >= 0) {
      points.push(this.center.add(new Vec2(this.radius, 0)));
    }
    if (this.start_angle.degrees < 90 && this.end_angle.degrees >= 90) {
      points.push(this.center.add(new Vec2(0, this.radius)));
    }
    if (this.start_angle.degrees < 180 && this.end_angle.degrees >= 180) {
      points.push(this.center.add(new Vec2(-this.radius, 0)));
    }
    if (this.start_angle.degrees < 270 && this.end_angle.degrees >= 270) {
      points.push(this.center.add(new Vec2(0, this.radius)));
    }
    if (this.start_angle.degrees < 360 && this.end_angle.degrees >= 360) {
      points.push(this.center.add(new Vec2(0, this.radius)));
    }
    return BBox.from_points(points);
  }
};
function arc_center_from_three_points(start, mid, end) {
  const sqrt_1_2 = Math.SQRT1_2;
  const center = new Vec2(0, 0);
  const y_delta_21 = mid.y - start.y;
  let x_delta_21 = mid.x - start.x;
  const y_delta_32 = end.y - mid.y;
  let x_delta_32 = end.x - mid.x;
  if (x_delta_21 == 0 && y_delta_32 == 0 || y_delta_21 == 0 && x_delta_32 == 0) {
    center.x = (start.x + end.x) / 2;
    center.y = (start.y + end.y) / 2;
    return center;
  }
  if (x_delta_21 == 0) {
    x_delta_21 = Number.EPSILON;
  }
  if (x_delta_32 == 0) x_delta_32 = -Number.EPSILON;
  let slope_a = y_delta_21 / x_delta_21;
  let slope_b = y_delta_32 / x_delta_32;
  const d_slope_a = slope_a * new Vec2(0.5 / y_delta_21, 0.5 / x_delta_21).magnitude;
  const d_slope_b = slope_b * new Vec2(0.5 / y_delta_32, 0.5 / x_delta_32).magnitude;
  if (slope_a == slope_b) {
    if (start == end) {
      center.x = (start.x + mid.x) / 2;
      center.y = (start.y + mid.y) / 2;
      return center;
    } else {
      slope_a += Number.EPSILON;
      slope_b -= Number.EPSILON;
    }
  }
  if (slope_a == 0) {
    slope_a = Number.EPSILON;
  }
  const slope_ab_start_end_y = slope_a * slope_b * (start.y - end.y);
  const d_slope_ab_start_end_y = slope_ab_start_end_y * Math.sqrt(
    d_slope_a / slope_a * d_slope_a / slope_a + d_slope_b / slope_b * d_slope_b / slope_b + sqrt_1_2 / (start.y - end.y) * (sqrt_1_2 / (start.y - end.y))
  );
  const slope_b_start_mid_x = slope_b * (start.x + mid.x);
  const d_slope_b_start_mid_x = slope_b_start_mid_x * Math.sqrt(
    d_slope_b / slope_b * d_slope_b / slope_b + sqrt_1_2 / (start.x + mid.x) * sqrt_1_2 / (start.x + mid.x)
  );
  const slope_a_mid_end_x = slope_a * (mid.x + end.x);
  const d_slope_a_mid_end_x = slope_a_mid_end_x * Math.sqrt(
    d_slope_a / slope_a * d_slope_a / slope_a + sqrt_1_2 / (mid.x + end.x) * sqrt_1_2 / (mid.x + end.x)
  );
  const twice_b_a_slope_diff = 2 * (slope_b - slope_a);
  const d_twice_b_a_slope_diff = 2 * Math.sqrt(d_slope_b * d_slope_b + d_slope_a * d_slope_a);
  const center_numerator_x = slope_ab_start_end_y + slope_b_start_mid_x - slope_a_mid_end_x;
  const d_center_numerator_x = Math.sqrt(
    d_slope_ab_start_end_y * d_slope_ab_start_end_y + d_slope_b_start_mid_x * d_slope_b_start_mid_x + d_slope_a_mid_end_x * d_slope_a_mid_end_x
  );
  const center_x = (slope_ab_start_end_y + slope_b_start_mid_x - slope_a_mid_end_x) / twice_b_a_slope_diff;
  const d_center_x = center_x * Math.sqrt(
    d_center_numerator_x / center_numerator_x * d_center_numerator_x / center_numerator_x + d_twice_b_a_slope_diff / twice_b_a_slope_diff * d_twice_b_a_slope_diff / twice_b_a_slope_diff
  );
  const center_numerator_y = (start.x + mid.x) / 2 - center_x;
  const d_center_numerator_y = Math.sqrt(1 / 8 + d_center_x * d_center_x);
  const center_first_term = center_numerator_y / slope_a;
  const d_center_first_term_y = center_first_term * Math.sqrt(
    d_center_numerator_y / center_numerator_y * d_center_numerator_y / center_numerator_y + d_slope_a / slope_a * d_slope_a / slope_a
  );
  const center_y = center_first_term + (start.y + mid.y) / 2;
  const d_center_y = Math.sqrt(
    d_center_first_term_y * d_center_first_term_y + 1 / 8
  );
  const rounded_100_center_x = Math.floor((center_x + 50) / 100) * 100;
  const rounded_100_center_y = Math.floor((center_y + 50) / 100) * 100;
  const rounded_10_center_x = Math.floor((center_x + 5) / 10) * 10;
  const rounded_10_center_y = Math.floor((center_y + 5) / 10) * 10;
  if (Math.abs(rounded_100_center_x - center_x) < d_center_x && Math.abs(rounded_100_center_y - center_y) < d_center_y) {
    center.x = rounded_100_center_x;
    center.y = rounded_100_center_y;
  } else if (Math.abs(rounded_10_center_x - center_x) < d_center_x && Math.abs(rounded_10_center_y - center_y) < d_center_y) {
    center.x = rounded_10_center_x;
    center.y = rounded_10_center_y;
  } else {
    center.x = center_x;
    center.y = center_y;
  }
  return center;
}
__name(arc_center_from_three_points, "arc_center_from_three_points");

// src/hurt/kicanvas/graphics/shapes.ts
var Circle = class {
  /**
   * Create a filled circle
   * @param center - center of circle
   * @param radius - circle radius
   * @param color - fill color
   */
  constructor(center, radius, color) {
    this.center = center;
    this.radius = radius;
    this.color = color;
  }
  static {
    __name(this, "Circle");
  }
};
var Arc2 = class {
  /**
   * Create a stroked arc
   * @param center - center of arc circle
   * @param radius - arc circle radius
   * @param start_angle - arc start angle
   * @param end_angle - arc end angle
   * @param color - stroke color
   */
  constructor(center, radius, start_angle, end_angle, width, color) {
    this.center = center;
    this.radius = radius;
    this.start_angle = start_angle;
    this.end_angle = end_angle;
    this.width = width;
    this.color = color;
  }
  static {
    __name(this, "Arc");
  }
};
var Polyline = class _Polyline {
  /**
   * Create a stroked polyline
   * @param points - line segment points
   * @param width - thickness of the rendered lines
   * @param color - stroke color
   */
  constructor(points, width, color) {
    this.points = points;
    this.width = width;
    this.color = color;
  }
  static {
    __name(this, "Polyline");
  }
  /**
   * Create a rectangular outline from a bounding box.
   * @param bb
   * @param width - thickness of the rendered lines
   * @param color - fill color
   */
  static from_BBox(bb, width, color) {
    return new _Polyline(
      [
        bb.top_left,
        bb.top_right,
        bb.bottom_right,
        bb.bottom_left,
        bb.top_left
      ],
      width,
      color
    );
  }
};
var Polygon = class _Polygon {
  /**
   * Create a filled polygon
   * @param points - point cloud representing the polygon
   * @param color - fill color
   */
  constructor(points, color) {
    this.points = points;
    this.color = color;
  }
  static {
    __name(this, "Polygon");
  }
  /**
   * Create a filled polygon from a bounding box.
   * @param bb
   * @param color - fill color
   */
  static from_BBox(bb, color) {
    return new _Polygon(
      [bb.top_left, bb.top_right, bb.bottom_right, bb.bottom_left],
      color
    );
  }
};

// src/hurt/kicanvas/graphics/renderer.ts
var Renderer = class {
  constructor(canvas) {
    this.canvas_size = new Vec2(0, 0);
    this.state = new RenderStateStack();
    this.#background_color = Color.black.copy();
    this.canvas = canvas;
    this.background_color = this.#background_color;
  }
  static {
    __name(this, "Renderer");
  }
  #current_bbox;
  #background_color;
  get background_color() {
    return this.#background_color;
  }
  set background_color(color) {
    this.#background_color = color;
    this.canvas.style.backgroundColor = this.background_color.to_css();
  }
  /**
   * Start a new bbox for automatically tracking bounding boxes of drawn objects.
   */
  start_bbox() {
    this.#current_bbox = new BBox(0, 0, 0, 0);
  }
  /**
   * Adds a bbox to the current bbox.
   */
  add_bbox(bb) {
    if (!this.#current_bbox) {
      return;
    }
    this.#current_bbox = BBox.combine([this.#current_bbox, bb], bb.context);
  }
  /**
   * Stop adding drawing to the current bbox and return it.
   */
  end_bbox(context) {
    const bb = this.#current_bbox;
    if (bb == null) {
      throw new Error("No current bbox");
    }
    bb.context = context;
    this.#current_bbox = null;
    return bb;
  }
  prep_circle(circle_or_center, radius, color) {
    let circle;
    if (circle_or_center instanceof Circle) {
      circle = circle_or_center;
    } else {
      circle = new Circle(
        circle_or_center,
        radius,
        color ?? this.state.fill
      );
    }
    if (!circle.color || circle.color.is_transparent_black) {
      circle.color = this.state.fill ?? Color.transparent_black;
    }
    circle.center = this.state.matrix.transform(circle.center);
    const radial = new Vec2(circle.radius, circle.radius);
    this.add_bbox(
      BBox.from_points([
        circle.center.add(radial),
        circle.center.sub(radial)
      ])
    );
    return circle;
  }
  prep_arc(arc_or_center, radius, start_angle, end_angle, width, color) {
    let arc2;
    if (arc_or_center instanceof Arc2) {
      arc2 = arc_or_center;
    } else {
      arc2 = new Arc2(
        arc_or_center,
        radius,
        start_angle ?? new Angle(0),
        end_angle ?? new Angle(Math.PI * 2),
        width ?? this.state.stroke_width,
        color ?? this.state.stroke
      );
    }
    if (!arc2.color || arc2.color.is_transparent_black) {
      arc2.color = this.state.stroke ?? Color.transparent_black;
    }
    const math_arc = new Arc(
      arc2.center,
      arc2.radius,
      arc2.start_angle,
      arc2.end_angle,
      arc2.width
    );
    const points = math_arc.to_polyline();
    this.line(new Polyline(points, arc2.width, arc2.color));
    return arc2;
  }
  prep_line(line_or_points, width, color) {
    let line;
    if (line_or_points instanceof Polyline) {
      line = line_or_points;
    } else {
      line = new Polyline(
        line_or_points,
        width ?? this.state.stroke_width,
        color ?? this.state.stroke
      );
    }
    if (!line.color || line.color.is_transparent_black) {
      line.color = this.state.stroke ?? Color.transparent_black;
    }
    line.points = Array.from(this.state.matrix.transform_all(line.points));
    let bbox = BBox.from_points(line.points);
    bbox = bbox.grow(line.width);
    this.add_bbox(bbox);
    return line;
  }
  prep_polygon(polygon_or_points, color) {
    let polygon;
    if (polygon_or_points instanceof Polygon) {
      polygon = polygon_or_points;
    } else {
      polygon = new Polygon(polygon_or_points, color ?? this.state.fill);
    }
    if (!polygon.color || polygon.color.is_transparent_black) {
      polygon.color = this.state.fill ?? Color.transparent_black;
    }
    polygon.points = Array.from(
      this.state.matrix.transform_all(polygon.points)
    );
    this.add_bbox(BBox.from_points(polygon.points));
    return polygon;
  }
  /** Draw a list of glyphs */
  glyphs(glyphs) {
  }
};
var RenderLayer = class {
  constructor(renderer, name) {
    this.renderer = renderer;
    this.name = name;
    this.composite_operation = "source-over";
  }
  static {
    __name(this, "RenderLayer");
  }
  dispose() {
    this.renderer.remove_layer(this);
  }
};
var RenderState = class _RenderState {
  constructor(matrix = Matrix3.identity(), fill = Color.black, stroke = Color.black, stroke_width = 0, flipped = false) {
    this.matrix = matrix;
    this.fill = fill;
    this.stroke = stroke;
    this.stroke_width = stroke_width;
    this.flipped = flipped;
  }
  static {
    __name(this, "RenderState");
  }
  copy() {
    return new _RenderState(
      this.matrix.copy(),
      this.fill?.copy(),
      this.stroke?.copy(),
      this.stroke_width,
      this.flipped
    );
  }
};
var RenderStateStack = class {
  static {
    __name(this, "RenderStateStack");
  }
  #stack;
  constructor() {
    this.#stack = [new RenderState()];
  }
  get top() {
    return this.#stack.at(-1);
  }
  /**
   * @returns the current transformation matrix
   */
  get matrix() {
    return this.top.matrix;
  }
  /**
   * Set the transformation matrix stack.
   */
  set matrix(mat) {
    this.top.matrix = mat;
  }
  get stroke() {
    return this.top.stroke;
  }
  set stroke(c) {
    this.top.stroke = c;
  }
  get fill() {
    return this.top.fill;
  }
  set fill(c) {
    this.top.fill = c;
  }
  get stroke_width() {
    return this.top.stroke_width;
  }
  set stroke_width(n) {
    this.top.stroke_width = n;
  }
  get flipped() {
    return this.top.flipped;
  }
  set flipped(f) {
    this.top.flipped = f;
  }
  /**
   * Multiply the current matrix with the given one
   */
  multiply(mat) {
    this.top.matrix.multiply_self(mat);
  }
  /**
   * Save the current state to the stack.
   */
  push() {
    this.#stack.push(this.top.copy());
  }
  /**
   * Pop the current transformation matrix off the stack and restore the
   * previous one.
   */
  pop() {
    this.#stack.pop();
  }
};

// src/hurt/kicanvas/base/array.ts
function as_array(x) {
  if (is_array(x)) {
    return x;
  }
  return [x];
}
__name(as_array, "as_array");
function iterable_as_array(x) {
  if (is_array(x)) {
    return x;
  }
  if (is_iterable(x)) {
    return Array.from(x);
  }
  return [x];
}
__name(iterable_as_array, "iterable_as_array");
var collator = new Intl.Collator(void 0, { numeric: true });
function sorted_by_numeric_strings(array, getter) {
  return array.slice().sort((a, b) => collator.compare(getter(a), getter(b)));
}
__name(sorted_by_numeric_strings, "sorted_by_numeric_strings");

// src/hurt/kicanvas/base/log.ts
var Logger = class {
  constructor(name, level = 1 /* INFO */) {
    this.name = name;
    this.level = level;
  }
  static {
    __name(this, "Logger");
  }
  #log(method, ...args) {
    method(
      `%c${this.name}:%c`,
      `color: ButtonText`,
      `color: inherit`,
      ...args
    );
  }
  debug(...args) {
    if (this.level >= 2 /* DEBUG */) {
      this.#log(console.debug, ...args);
    }
  }
  info(...args) {
    if (this.level >= 1 /* INFO */) {
      this.#log(console.info.bind(globalThis.console), ...args);
    }
  }
  warn(...args) {
    if (this.level >= 0 /* ERROR */) {
      this.#log(console.warn, ...args);
    }
  }
  error(...args) {
    if (this.level >= 0 /* ERROR */) {
      this.#log(console.error, ...args);
    }
  }
};
var default_logger = new Logger("kicanvas");
function warn(...args) {
  default_logger.warn(...args);
}
__name(warn, "warn");

// src/hurt/kicanvas/kicad/tokenizer.ts
var EOF = "";
var Token = class {
  /**
   * Create a new Token
   */
  constructor(type, value = null) {
    this.type = type;
    this.value = value;
  }
  static {
    __name(this, "Token");
  }
  static {
    this.OPEN = /* @__PURE__ */ Symbol("opn");
  }
  static {
    this.CLOSE = /* @__PURE__ */ Symbol("clo");
  }
  static {
    this.ATOM = /* @__PURE__ */ Symbol("atm");
  }
  static {
    this.NUMBER = /* @__PURE__ */ Symbol("num");
  }
  static {
    this.STRING = /* @__PURE__ */ Symbol("str");
  }
};
function is_digit(c) {
  return c >= "0" && c <= "9";
}
__name(is_digit, "is_digit");
function is_alpha(c) {
  return c >= "A" && c <= "Z" || c >= "a" && c <= "z";
}
__name(is_alpha, "is_alpha");
function is_whitespace(c) {
  return c === EOF || c === " " || c === "\n" || c === "\r" || c === "	";
}
__name(is_whitespace, "is_whitespace");
function is_atom(c) {
  return is_alpha(c) || is_digit(c) || [
    "_",
    "-",
    ":",
    "!",
    ".",
    "[",
    "]",
    "{",
    "}",
    "@",
    "*",
    "/",
    "&",
    "#",
    "%",
    "+",
    "=",
    "~",
    "$",
    "|"
  ].includes(c);
}
__name(is_atom, "is_atom");
function error_context(input, index) {
  let start = input.slice(0, index).lastIndexOf("\n");
  if (start < 0) start = 0;
  let end = input.slice(index).indexOf("\n");
  if (end < 0) end = 20;
  return input.slice(start, index + end);
}
__name(error_context, "error_context");
function* tokenize(input) {
  const open_token = new Token(Token.OPEN);
  const close_token = new Token(Token.CLOSE);
  let state = 0 /* none */;
  let start_idx = 0;
  let escaping = false;
  for (let i = 0; i < input.length + 1; i++) {
    const c = i < input.length ? input[i] : EOF;
    if (state == 0 /* none */) {
      if (c === "(") {
        yield open_token;
        continue;
      } else if (c === ")") {
        yield close_token;
        continue;
      } else if (c === '"') {
        state = 1 /* string */;
        start_idx = i;
        continue;
      } else if (c === "-" || c == "+" || is_digit(c)) {
        state = 2 /* number */;
        start_idx = i;
        continue;
      } else if (is_alpha(c) || ["*", "&", "$", "/", "%", "|"].includes(c)) {
        state = 3 /* atom */;
        start_idx = i;
        continue;
      } else if (is_whitespace(c)) {
        continue;
      } else {
        throw new Error(
          `Unexpected character at index ${i}: ${c}
Context: ${error_context(
            input,
            i
          )}`
        );
      }
    } else if (state == 3 /* atom */) {
      if (is_atom(c)) {
        continue;
      } else if (c === ")" || is_whitespace(c)) {
        yield new Token(Token.ATOM, input.substring(start_idx, i));
        state = 0 /* none */;
        if (c === ")") {
          yield close_token;
        }
      } else {
        throw new Error(
          `Unexpected character while tokenizing atom at index ${i}: ${c}
Context: ${error_context(
            input,
            i
          )}`
        );
      }
    } else if (state == 2 /* number */) {
      if (c === "." || is_digit(c)) {
        continue;
      } else if (c.toLowerCase() === "x") {
        state = 4 /* hex */;
        continue;
      } else if (["+", "-", "a", "b", "c", "d", "e", "f"].includes(
        c.toLowerCase()
      )) {
        state = 3 /* atom */;
        continue;
      } else if (is_atom(c)) {
        state = 3 /* atom */;
        continue;
      } else if (c === ")" || is_whitespace(c)) {
        yield new Token(
          Token.NUMBER,
          parseFloat(input.substring(start_idx, i))
        );
        state = 0 /* none */;
        if (c === ")") {
          yield close_token;
        }
        continue;
      } else {
        throw new Error(
          `Unexpected character at index ${i}: ${c}, expected numeric.
Context: ${error_context(
            input,
            i
          )}`
        );
      }
    } else if (state == 4 /* hex */) {
      if (is_digit(c) || ["a", "b", "c", "d", "e", "f", "_"].includes(c.toLowerCase())) {
        continue;
      } else if (c === ")" || is_whitespace(c)) {
        const hexstr = input.substring(start_idx, i).replace("_", "");
        yield new Token(Token.NUMBER, Number.parseInt(hexstr, 16));
        state = 0 /* none */;
        if (c === ")") {
          yield close_token;
        }
        continue;
      } else if (is_atom(c)) {
        state = 3 /* atom */;
        continue;
      } else {
        throw new Error(
          `Unexpected character at index ${i}: ${c}, expected hexadecimal.
Context: ${error_context(
            input,
            i
          )}`
        );
      }
    } else if (state == 1 /* string */) {
      if (!escaping && c === '"') {
        yield new Token(
          Token.STRING,
          input.substring((start_idx ?? 0) + 1, i).replaceAll("\\n", "\n").replaceAll("\\\\", "\\")
        );
        state = 0 /* none */;
        escaping = false;
        continue;
      } else if (!escaping && c === "\\") {
        escaping = true;
        continue;
      } else {
        escaping = false;
        continue;
      }
    } else {
      throw new Error(
        `Unknown tokenizer state ${state}
Context: ${error_context(
          input,
          i
        )}`
      );
    }
  }
}
__name(tokenize, "tokenize");
function* listify_tokens(tokens) {
  let token;
  let it;
  while (true) {
    it = tokens.next();
    token = it.value;
    switch (token?.type) {
      case Token.ATOM:
      case Token.STRING:
      case Token.NUMBER:
        yield token.value;
        break;
      case Token.OPEN:
        yield Array.from(listify_tokens(tokens));
        break;
      case Token.CLOSE:
      case void 0:
        return;
    }
  }
}
__name(listify_tokens, "listify_tokens");
function listify(src) {
  const tokens = tokenize(src);
  return Array.from(listify_tokens(tokens));
}
__name(listify, "listify");

// src/hurt/kicanvas/kicad/parser.ts
var log = new Logger("kicanvas:parser");
var T = {
  any(obj, name, e) {
    return e;
  },
  boolean(obj, name, e) {
    switch (e) {
      case "false":
      case "no":
        return false;
      case "true":
      case "yes":
        return true;
      default:
        return e ? true : false;
    }
  },
  string(obj, name, e) {
    if (is_string(e)) {
      return e;
    } else {
      return void 0;
    }
  },
  number(obj, name, e) {
    if (is_number(e)) {
      return e;
    } else {
      return void 0;
    }
  },
  item(type, ...args) {
    return (obj, name, e) => {
      return new type(e, ...args);
    };
  },
  object(start, ...defs) {
    return (obj, name, e) => {
      let existing = {};
      if (start !== null) {
        existing = obj[name] ?? start ?? {};
      }
      return {
        ...existing,
        ...parse_expr(e, P.start(name), ...defs)
      };
    };
  },
  vec2(obj, name, e) {
    const el = e;
    return new Vec2(el[1], el[2]);
  },
  color(obj, name, e) {
    const el = e;
    return new Color(el[1] / 255, el[2] / 255, el[3] / 255, el[4]);
  },
  /**
   * Choose a type processor by prefix
   *
   * Example: `choice[("xy", T.vec2), ("color", T.color)]`
   *  - if input is `(xy 1 2)`, use `T.vec2` to parse input
   *  - if input is `(color 1 2 3)`, use `T.color` to parse input
   */
  choice(...fns) {
    return (obj, name, e) => {
      const e_str = e;
      for (const [prefix, fn] of fns) {
        if (prefix === e_str[0]) {
          return fn(obj, name, e);
        }
      }
      throw new Error(`No matched for ${e}`);
    };
  }
};
var P = {
  /**
   * Checks that the first item in the list is "name". For example,
   * (thing 1 2 3) would use start("thing").
   */
  start(name) {
    return {
      kind: 0 /* start */,
      name,
      fn: T.string
    };
  },
  /**
   * Accepts a positional argument. For example,
   * (1 2 3) with positional("first", T.number) would end up with {first: 1}.
   */
  positional(name, typefn = T.any) {
    return {
      kind: 1 /* positional */,
      name,
      fn: typefn
    };
  },
  /**
   * Accepts a pair. For example, ((a 1)) with pair(a) would end up with {a: 1}.
   */
  pair(name, typefn = T.any) {
    return {
      kind: 2 /* pair */,
      name,
      accepts: [name],
      fn: /* @__PURE__ */ __name((obj, name2, e) => {
        return typefn(obj, name2, e[1]);
      }, "fn")
    };
  },
  /**
   * Accepts a list. For example ((a 1 2 3)) with list(a) would end up with {a: [1, 2, 3]}.
   */
  list(name, typefn = T.any) {
    return {
      kind: 3 /* list */,
      name,
      accepts: [name],
      fn: /* @__PURE__ */ __name((obj, name2, e) => {
        return e.slice(1).map((n) => typefn(obj, name2, n));
      }, "fn")
    };
  },
  /**
   * Accepts a collection. For example ((a 1) (a 2) (a 3)) with collection("items", "a")
   * would end up with {items: [[a, 1], [a, 2], [a, 3]]}.
   */
  collection(name, accept, typefn = T.any) {
    return {
      kind: 5 /* item_list */,
      name,
      accepts: [accept],
      fn: /* @__PURE__ */ __name((obj, name2, e) => {
        const list = obj[name2] ?? [];
        list.push(typefn(obj, name2, e));
        return list;
      }, "fn")
    };
  },
  /**
   * Like collection but creates a map instead of an array.. For example
   * ((a key1 1) (a key2 2) (a key3 3)) with collection_map("items", "a")
   * would end up with {items: {key1: [a, key1, 2], ...}.
   */
  mapped_collection(name, accept, keyfn, typefn = T.any) {
    return {
      kind: 5 /* item_list */,
      name,
      accepts: [accept],
      fn: /* @__PURE__ */ __name((obj, name2, e) => {
        const map2 = obj[name2] ?? /* @__PURE__ */ new Map();
        const val = typefn(obj, name2, e);
        const key2 = keyfn(val);
        map2.set(key2, val);
        return map2;
      }, "fn")
    };
  },
  /**
   * Accepts a dictionary. For example ((thing a 1) (thing b 2) (thing c 3)) with
   * dict("things", "thing") would end up with {things: {a: 1, b: 2, c: 3}}.
   */
  dict(name, accept, typefn = T.any) {
    return {
      kind: 5 /* item_list */,
      name,
      accepts: [accept],
      fn: /* @__PURE__ */ __name((obj, name2, e) => {
        const el = e;
        const rec = obj[name2] ?? {};
        rec[el[1]] = typefn(obj, name2, el.slice(2));
        return rec;
      }, "fn")
    };
  },
  /**
   * Accepts an atom. For example (locked) and ((locked)) with atom("locked")
   * would end up with {locked: true}. Atoms can also be mutually exclusive
   * options, for example atom("align", ["left", "right"]) would process
   * (left) as {align: "left"} and (right) as {align: "right"}.
   */
  atom(name, values) {
    let typefn;
    if (values) {
      typefn = T.string;
    } else {
      typefn = T.boolean;
      values = [name];
    }
    return {
      kind: 4 /* atom */,
      name,
      accepts: values,
      fn(obj, name2, e) {
        if (Array.isArray(e) && e.length == 1) {
          e = e[0];
        }
        return typefn(obj, name2, e);
      }
    };
  },
  /**
   * Accepts an expression. For example ((thing a 1 b)) with expr("thing")
   * would end up with {thing: ["thing", a, 1, b]}.
   */
  expr(name, typefn = T.any) {
    return {
      kind: 6 /* expr */,
      name,
      accepts: [name],
      fn: typefn
    };
  },
  /**
   * Accepts an expression that describes a simple object with the given
   * property definitions. For example ((thing (a 1) (b 2))) with
   * object("thing", P.pair("a"), P.pair("b")) would end up with
   * {thing: {a: 1, b: 2}}.
   */
  object(name, start, ...defs) {
    return P.expr(name, T.object(start, ...defs));
  },
  /**
   * Accepts an expression that describes an object that can be used to
   * construct the given Item type. An Item is any class that takes
   * a List as its first constructor parameter.
   */
  item(name, item_type, ...args) {
    return P.expr(name, T.item(item_type, ...args));
  },
  /**
   * Accepts an expression that describes a 2D vector. For example,
   * ((xy 1 2)) with vec2("xy") would end up with {xy: Vec2(1, 2)}.
   */
  vec2(name) {
    return P.expr(name, T.vec2);
  },
  color(name = "color") {
    return P.expr(name, T.color);
  }
};
function parse_expr(expr, ...defs) {
  if (is_string(expr)) {
    log.info(`Parsing expression with ${expr.length} chars`);
    expr = listify(expr);
    if (expr.length == 1 && Array.isArray(expr[0])) {
      expr = expr[0];
    }
  }
  const defs_map = /* @__PURE__ */ new Map();
  let start_def;
  let n = 0;
  for (const def of defs) {
    if (def.kind == 0 /* start */) {
      start_def = def;
    } else if (def.kind == 1 /* positional */) {
      defs_map.set(n, def);
      n++;
    } else {
      for (const a of def.accepts) {
        defs_map.set(a, def);
      }
    }
  }
  if (start_def) {
    const acceptable_start_strings = as_array(start_def.name);
    const first2 = expr.at(0);
    if (!acceptable_start_strings.includes(first2)) {
      throw new Error(
        `Expression must start with ${start_def.name}, but found ${first2} in ${expr}`
      );
    }
    expr = expr.slice(1);
  }
  const out = {};
  n = 0;
  for (const element of expr) {
    let def = null;
    if (is_string(element)) {
      def = defs_map.get(element);
    }
    if (!def && (is_string(element) || is_number(element))) {
      def = defs_map.get(n);
      if (!def) {
        log.warn(
          `Bare element ${element} is undefined at position ${n}`
        );
        continue;
      }
      n++;
    }
    if (!def && Array.isArray(element)) {
      def = defs_map.get(element[0]);
    }
    if (!def) {
      log.warn(
        `No definition found for element ${Array.isArray(element) ? element[0] : element}`
      );
      continue;
    }
    const value = def.fn(out, def.name, element);
    out[def.name] = value;
  }
  return out;
}
__name(parse_expr, "parse_expr");

// src/hurt/kicanvas/kicad/common.ts
function unescape_string(str) {
  const escape_vars = {
    dblquote: '"',
    quote: "'",
    lt: "<",
    gt: ">",
    backslash: "\\",
    slash: "/",
    bar: "|",
    comma: ",",
    colon: ":",
    space: " ",
    dollar: "$",
    tab: "	",
    return: "\n",
    brace: "{"
  };
  for (const [k, v] of Object.entries(escape_vars)) {
    str = str.replaceAll("{" + k + "}", v);
  }
  return str;
}
__name(unescape_string, "unescape_string");
function expand_text_vars(text, resolveable) {
  text = unescape_string(text);
  if (resolveable === void 0) {
    return text;
  }
  let last_len;
  let retry_count = 8;
  const resolved = [];
  do {
    last_len = resolved.length;
    retry_count -= 1;
    text = text.replaceAll(
      /(\$\{(.+?)\})/g,
      (substring, all, name) => {
        if (resolved.includes(name)) {
          log.warn(`Cycle reference "${name}" in text "${text}"`);
          return all;
        }
        const val = resolveable.resolve_text_var(name);
        if (val === void 0) {
          return all;
        }
        resolved.push(name);
        return val;
      }
    );
  } while (last_len !== resolved.length || retry_count === 0);
  return text;
}
__name(expand_text_vars, "expand_text_vars");
var At = class _At {
  constructor(expr) {
    this.position = new Vec2(0, 0);
    this.rotation = 0;
    this.unlocked = false;
    if (expr) {
      const parsed = parse_expr(
        expr,
        P.start("at"),
        P.positional("x", T.number),
        P.positional("y", T.number),
        P.positional("rotation", T.number),
        P.atom("unlocked")
      );
      this.position.set(parsed.x, parsed.y);
      this.rotation = parsed.rotation ?? this.rotation;
      this.unlocked = parsed.unlocked ?? this.unlocked;
    }
  }
  static {
    __name(this, "At");
  }
  copy() {
    const at = new _At();
    at.position = this.position.copy();
    at.rotation = this.rotation;
    at.unlocked = this.unlocked;
    return at;
  }
};
var PaperSize = {
  User: [431.8, 279.4],
  A0: [1189, 841],
  A1: [841, 594],
  A2: [594, 420],
  A3: [420, 297],
  A4: [297, 210],
  A5: [210, 148],
  A: [279.4, 215.9],
  B: [431.8, 279.4],
  C: [558.8, 431.8],
  D: [863.6, 558.8],
  E: [1117.6, 863.6],
  USLetter: [279.4, 215.9],
  USLegal: [355.6, 215.9],
  USLedger: [431.8, 279.4]
};
var Paper = class {
  constructor(expr) {
    this.portrait = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("paper"),
        P.atom("size", Object.keys(PaperSize)),
        P.positional("width", T.number),
        P.positional("height", T.number),
        P.atom("portrait")
      )
    );
    const paper_size = PaperSize[this.size];
    if (!this.width && paper_size) {
      this.width = paper_size[0];
    }
    if (!this.height && paper_size) {
      this.height = paper_size[1];
    }
    if (this.size != "User" && this.portrait) {
      [this.width, this.height] = [this.height, this.width];
    }
  }
  static {
    __name(this, "Paper");
  }
};
var TitleBlock = class {
  constructor(expr) {
    this.title = "";
    this.date = "";
    this.rev = "";
    this.company = "";
    this.comment = {};
    if (expr) {
      Object.assign(
        this,
        parse_expr(
          expr,
          P.start("title_block"),
          P.pair("title", T.string),
          P.pair("date", T.string),
          P.pair("rev", T.string),
          P.pair("company", T.string),
          P.expr("comment", (obj, name, e) => {
            const ep = e;
            const record = obj[name] ?? {};
            record[ep[1]] = ep[2];
            return record;
          })
        )
      );
    }
  }
  static {
    __name(this, "TitleBlock");
  }
  resolve_text_var(name) {
    return (/* @__PURE__ */ new Map([
      ["ISSUE_DATE", this.date],
      ["REVISION", this.rev],
      ["TITLE", this.title],
      ["COMPANY", this.company],
      ["COMMENT1", this.comment[1] ?? ""],
      ["COMMENT2", this.comment[2] ?? ""],
      ["COMMENT3", this.comment[3] ?? ""],
      ["COMMENT4", this.comment[4] ?? ""],
      ["COMMENT5", this.comment[5] ?? ""],
      ["COMMENT6", this.comment[6] ?? ""],
      ["COMMENT7", this.comment[7] ?? ""],
      ["COMMENT8", this.comment[8] ?? ""],
      ["COMMENT9", this.comment[9] ?? ""]
    ])).get(name);
  }
};
var Effects = class _Effects {
  constructor(expr) {
    this.font = new Font();
    this.justify = new Justify();
    this.hide = false;
    if (expr) {
      Object.assign(
        this,
        parse_expr(
          expr,
          P.start("effects"),
          P.item("font", Font),
          P.item("justify", Justify),
          P.atom("hide"),
          P.color()
        )
      );
    }
  }
  static {
    __name(this, "Effects");
  }
  copy() {
    const e = new _Effects();
    e.font = this.font.copy();
    e.justify = this.justify.copy();
    e.hide = this.hide;
    return e;
  }
};
var Font = class _Font {
  constructor(expr) {
    this.size = new Vec2(1.27, 1.27);
    this.thickness = 0;
    this.bold = false;
    this.italic = false;
    this.color = Color.transparent_black;
    if (expr) {
      Object.assign(
        this,
        parse_expr(
          expr,
          P.start("font"),
          P.pair("face", T.string),
          P.vec2("size"),
          P.pair("thickness", T.number),
          P.atom("bold"),
          P.atom("italic"),
          P.pair("line_spacing", T.number),
          P.color()
        )
      );
      [this.size.x, this.size.y] = [this.size.y, this.size.x];
    }
  }
  static {
    __name(this, "Font");
  }
  copy() {
    const f = new _Font();
    f.face = this.face;
    f.size = this.size.copy();
    f.thickness = this.thickness;
    f.bold = this.bold;
    f.italic = this.italic;
    return f;
  }
};
var Justify = class _Justify {
  constructor(expr) {
    this.horizontal = "center";
    this.vertical = "center";
    this.mirror = false;
    if (expr) {
      Object.assign(
        this,
        parse_expr(
          expr,
          P.start("justify"),
          P.atom("horizontal", ["left", "right"]),
          P.atom("vertical", ["top", "bottom"]),
          P.atom("mirror")
        )
      );
    }
  }
  static {
    __name(this, "Justify");
  }
  copy() {
    const j = new _Justify();
    j.horizontal = this.horizontal;
    j.vertical = this.vertical;
    j.mirror = this.mirror;
    return j;
  }
};
var Stroke = class {
  constructor(expr) {
    this.type = "default";
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("stroke"),
        P.pair("width", T.number),
        P.pair("type", T.string),
        P.color()
      )
    );
  }
  static {
    __name(this, "Stroke");
  }
  static default_value() {
    return {
      width: 0,
      type: "default",
      color: Color.transparent_black
    };
  }
};
var EmbeddedFile = class {
  static {
    __name(this, "EmbeddedFile");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("file"),
        P.pair("name", T.string),
        P.pair("type", T.string),
        P.pair("data", T.string),
        P.pair("checksum", T.string)
      )
    );
  }
  async decompress_file() {
    if (!this.data) {
      return void 0;
    }
    return void 0;
  }
};
var StrokeParams = class _StrokeParams {
  static {
    __name(this, "StrokeParams");
  }
  static {
    /** ISO 128-2 line correction factor */
    this.line_correction = 1;
  }
  /** Calculate the length of a dot in a dashed line. */
  static dot_length(line) {
    return Math.max(1 - _StrokeParams.line_correction, 0.2) * line;
  }
  /** Calculate the length of a gap in a dashed line. */
  static gap_length(line, stroke) {
    const gap_ratio = stroke.dashed_line_gap_ratio;
    return Math.max(gap_ratio + _StrokeParams.line_correction, 1) * line;
  }
  /** Calculate the length of a dash in a dashed line. */
  static dash_length(line, stroke) {
    const dash_ratio = stroke.dashed_line_dash_ratio;
    return Math.max(dash_ratio - _StrokeParams.line_correction, 1) * line;
  }
  /** Solid line, gap: 3, dash: 12. */
  static default_value() {
    return {
      stroke: Stroke.default_value(),
      dashed_line_gap_ratio: 3,
      dashed_line_dash_ratio: 12
    };
  }
};
var Net = class {
  static {
    __name(this, "Net");
  }
  constructor(expr) {
    const parts = expr;
    if (parts.length === 2 && typeof parts[1] === "string") {
      this.name = parts[1];
      return;
    }
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("net"),
        P.positional("number", T.number),
        P.positional("name", T.string)
      )
    );
  }
};

// src/hurt/kicanvas/kicad/board.ts
var KicadPCB = class {
  constructor(filename, expr) {
    this.filename = filename;
    this.general = {
      thickness: 1.6,
      legacy_teardrops: false
    };
    this.title_block = new TitleBlock();
    this.properties = /* @__PURE__ */ new Map();
    this.layers = [];
    this.nets = [];
    this.footprints = [];
    this.zones = [];
    this.segments = [];
    this.vias = [];
    this.drawings = [];
    this.groups = [];
    this.embedded_fonts = false;
    this.embedded_files = [];
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("kicad_pcb"),
        P.pair("version", T.number),
        P.pair("generator", T.string),
        P.pair("generator_version", T.string),
        P.object(
          "general",
          {},
          P.pair("thickness", T.number),
          P.pair("legacy_teardrops", T.boolean)
        ),
        P.item("paper", Paper),
        P.item("title_block", TitleBlock),
        P.list("layers", T.item(Layer)),
        P.item("setup", Setup),
        P.mapped_collection(
          "properties",
          "property",
          (p) => p.name,
          T.item(Property, this)
        ),
        P.collection("nets", "net", T.item(Net)),
        P.collection(
          "footprints",
          "footprint",
          T.item(Footprint, this)
        ),
        P.collection("zones", "zone", T.item(Zone, this)),
        P.collection("segments", "segment", T.item(LineSegment, this)),
        P.collection("segments", "arc", T.item(ArcSegment, this)),
        P.collection("vias", "via", T.item(Via, this)),
        P.collection("drawings", "dimension", T.item(Dimension, this)),
        P.collection("drawings", "gr_line", T.item(GrLine, this)),
        P.collection("drawings", "gr_circle", T.item(GrCircle, this)),
        P.collection("drawings", "gr_arc", T.item(GrArc, this)),
        P.collection("drawings", "gr_poly", T.item(GrPoly, this)),
        P.collection("drawings", "gr_rect", T.item(GrRect, this)),
        P.collection("drawings", "gr_text", T.item(GrText, this)),
        P.collection("groups", "group", T.item(Group)),
        P.pair("embedded_fonts", T.boolean),
        P.list("embedded_files", T.item(EmbeddedFile))
      )
    );
    this.nets.sort((a, b) => a.number - b.number);
  }
  static {
    __name(this, "KicadPCB");
  }
  *items() {
    yield* this.drawings;
    yield* this.vias;
    yield* this.segments;
    yield* this.zones;
    yield* this.footprints;
  }
  resolve_text_var(name) {
    if (name == "FILENAME") {
      return this.filename;
    }
    if (this.properties.has(name)) {
      return this.properties.get(name).value;
    }
    return this.title_block.resolve_text_var(name);
  }
  get edge_cuts_bbox() {
    let bbox = new BBox(0, 0, 0, 0);
    for (const item of this.drawings) {
      if (item.layer != "Edge.Cuts" || !(item instanceof GraphicItem)) {
        continue;
      }
      bbox = BBox.combine([bbox, item.bbox]);
    }
    return bbox;
  }
  find_footprint(uuid_or_ref) {
    for (const fp of this.footprints) {
      if (fp.unique_id == uuid_or_ref || fp.reference == uuid_or_ref) {
        return fp;
      }
    }
    return null;
  }
  get_netname_by_number(net_number) {
    return this.nets[net_number]?.name;
  }
};
var Property = class {
  static {
    __name(this, "Property");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("property"),
        P.positional("name", T.string),
        P.positional("value", T.string)
      )
    );
  }
};
var LineSegment = class {
  constructor(expr, parent) {
    this.parent = parent;
    this.locked = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("segment"),
        P.vec2("start"),
        P.vec2("end"),
        P.pair("width", T.number),
        P.pair("layer", T.string),
        P.pair("net", T.any),
        P.atom("locked"),
        P.pair("uuid", T.string),
        P.pair("tstamp", T.string)
      )
    );
  }
  static {
    __name(this, "LineSegment");
  }
  get unique_id() {
    return this.uuid ?? this.tstamp;
  }
  get netname() {
    return this.parent.get_netname_by_number(this.net);
  }
};
var ArcSegment = class {
  constructor(expr, parent) {
    this.parent = parent;
    this.locked = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("arc"),
        P.vec2("start"),
        P.vec2("mid"),
        P.vec2("end"),
        P.pair("width", T.number),
        P.pair("layer", T.string),
        P.pair("net", T.any),
        P.atom("locked"),
        P.pair("tstamp", T.string),
        P.pair("uuid", T.string)
      )
    );
  }
  static {
    __name(this, "ArcSegment");
  }
  get unique_id() {
    return this.uuid ?? this.tstamp;
  }
  get netname() {
    return this.parent.get_netname_by_number(this.net);
  }
};
var Via = class {
  constructor(expr, parent) {
    this.parent = parent;
    this.type = "through-hole";
    this.remove_unused_layers = false;
    this.keep_end_layers = false;
    this.locked = false;
    this.free = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("via"),
        P.atom("type", ["blind", "micro", "through-hole"]),
        P.item("at", At),
        P.pair("size", T.number),
        P.pair("drill", T.number),
        P.list("layers", T.string),
        P.pair("net", T.any),
        P.atom("locked"),
        P.atom("free"),
        P.atom("remove_unused_layers"),
        P.atom("keep_end_layers"),
        P.pair("tstamp", T.string),
        P.pair("uuid", T.string)
      )
    );
  }
  static {
    __name(this, "Via");
  }
  get unique_id() {
    return this.uuid ?? this.tstamp;
  }
  get netname() {
    return this.parent.get_netname_by_number(this.net);
  }
};
var Zone = class {
  constructor(expr, parent) {
    this.parent = parent;
    this.locked = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("zone"),
        P.atom("locked"),
        P.pair("net", T.any),
        P.pair("net_name", T.string),
        P.pair("net_name", T.string),
        P.pair("name", T.string),
        P.pair("layer", T.string),
        P.list("layers", T.string),
        P.object(
          "hatch",
          {},
          P.positional("style", T.string),
          P.positional("pitch", T.number)
        ),
        P.pair("priority", T.number),
        P.object(
          "connect_pads",
          {},
          P.positional("type", T.string),
          P.pair("clearance", T.number)
        ),
        P.pair("min_thickness", T.number),
        P.pair("filled_areas_thickness", T.boolean),
        P.item("keepout", ZoneKeepout),
        P.item("fill", ZoneFill),
        P.collection("polygons", "polygon", T.item(Poly)),
        P.collection(
          "filled_polygons",
          "filled_polygon",
          T.item(FilledPolygon)
        ),
        P.pair("tstamp", T.string),
        P.pair("uuid", T.string)
      )
    );
  }
  static {
    __name(this, "Zone");
  }
  get unique_id() {
    return this.uuid ?? this.tstamp;
  }
};
var ZoneKeepout = class {
  static {
    __name(this, "ZoneKeepout");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("keepout"),
        P.pair("tracks", T.string),
        P.pair("vias", T.string),
        P.pair("pads", T.string),
        P.pair("copperpour", T.string),
        P.pair("footprints", T.string)
      )
    );
  }
};
var ZoneFill = class {
  constructor(expr) {
    this.fill = false;
    this.mode = "solid";
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("fill"),
        P.positional("fill", T.boolean),
        P.pair("mode", T.string),
        P.pair("thermal_gap", T.number),
        P.pair("thermal_bridge_width", T.number),
        P.expr(
          "smoothing",
          T.object(
            {},
            P.positional("style", T.string),
            P.pair("radius", T.number)
          )
        ),
        P.pair("radius", T.number),
        P.pair("island_removal_mode", T.number),
        P.pair("island_area_min", T.number),
        P.pair("hatch_thickness", T.number),
        P.pair("hatch_gap", T.number),
        P.pair("hatch_orientation", T.number),
        P.pair("hatch_smoothing_level", T.number),
        P.pair("hatch_smoothing_value", T.number),
        P.pair("hatch_border_algorithm", T.string),
        P.pair("hatch_min_hole_area", T.number)
      )
    );
  }
  static {
    __name(this, "ZoneFill");
  }
};
var Layer = class {
  static {
    __name(this, "Layer");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.positional("ordinal", T.number),
        P.positional("canonical_name", T.string),
        P.positional("type", T.string),
        P.positional("user_name", T.string)
      )
    );
  }
};
var Setup = class {
  constructor(expr) {
    this.allow_soldermask_bridges_in_footprints = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("setup"),
        P.pair("pad_to_mask_clearance", T.number),
        P.pair("solder_mask_min_width", T.number),
        P.pair("pad_to_paste_clearance", T.number),
        P.pair("pad_to_paste_clearance_ratio", T.number),
        P.pair("allow_soldermask_bridges_in_footprints", T.boolean),
        P.vec2("aux_axis_origin"),
        P.vec2("grid_origin"),
        P.item("pcbplotparams", PCBPlotParams),
        P.item("stackup", Stackup)
      )
    );
  }
  static {
    __name(this, "Setup");
  }
};
var PCBPlotParams = class {
  constructor(expr) {
    this.disableapertmacros = false;
    this.usegerberextensions = false;
    this.usegerberattributes = false;
    this.usegerberadvancedattributes = false;
    this.creategerberjobfile = false;
    this.svguseinch = false;
    this.excludeedgelayer = false;
    this.plotframeref = false;
    this.viasonmask = false;
    this.useauxorigin = false;
    this.pdf_front_fp_property_popups = true;
    this.pdf_back_fp_property_popups = true;
    this.pdf_metadata = true;
    this.pdf_single_document = false;
    this.dxfpolygonmode = false;
    this.dxfimperialunits = false;
    this.dxfusepcbnewfont = false;
    this.psnegative = false;
    this.psa4output = false;
    this.plotreference = false;
    this.plotvalue = false;
    this.plotinvisibletext = false;
    this.sketchpadsonfab = false;
    this.subtractmaskfromsilk = false;
    this.plot_black_and_white = true;
    this.plotpadnumbers = false;
    this.hidednponfab = false;
    this.sketchdnponfab = true;
    this.crossoutdnponfab = true;
    this.mirror = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("pcbplotparams"),
        P.pair("layerselection", T.number),
        P.pair("disableapertmacros", T.boolean),
        P.pair("usegerberextensions", T.boolean),
        P.pair("usegerberattributes", T.boolean),
        P.pair("usegerberadvancedattributes", T.boolean),
        P.pair("creategerberjobfile", T.boolean),
        P.pair("gerberprecision", T.number),
        P.pair("svguseinch", T.boolean),
        P.pair("svgprecision", T.number),
        P.pair("excludeedgelayer", T.boolean),
        P.pair("plotframeref", T.boolean),
        P.pair("viasonmask", T.boolean),
        P.pair("mode", T.number),
        P.pair("useauxorigin", T.boolean),
        P.pair("hpglpennumber", T.number),
        P.pair("hpglpenspeed", T.number),
        P.pair("hpglpendiameter", T.number),
        P.pair("pdf_front_fp_property_popups", T.boolean),
        P.pair("pdf_back_fp_property_popups", T.boolean),
        P.pair("pdf_metadata", T.boolean),
        P.pair("pdf_single_document", T.boolean),
        P.pair("dxfpolygonmode", T.boolean),
        P.pair("dxfimperialunits", T.boolean),
        P.pair("dxfusepcbnewfont", T.boolean),
        P.pair("psnegative", T.boolean),
        P.pair("psa4output", T.boolean),
        P.pair("plotreference", T.boolean),
        P.pair("plotvalue", T.boolean),
        P.pair("plotinvisibletext", T.boolean),
        P.pair("sketchpadsonfab", T.boolean),
        P.pair("subtractmaskfromsilk", T.boolean),
        P.pair("plotpadnumbers", T.boolean),
        P.pair("plot_black_and_white", T.boolean),
        P.pair("hidednponfab", T.boolean),
        P.pair("sketchdnponfab", T.boolean),
        P.pair("crossoutdnponfab", T.boolean),
        P.pair("outputformat", T.number),
        P.pair("mirror", T.boolean),
        P.pair("drillshape", T.number),
        P.pair("scaleselection", T.number),
        P.pair("outputdirectory", T.string),
        P.pair("plot_on_all_layers_selection", T.number),
        P.pair("dashed_line_dash_ratio", T.number),
        P.pair("dashed_line_gap_ratio", T.number)
      )
    );
  }
  static {
    __name(this, "PCBPlotParams");
  }
};
var Stackup = class {
  constructor(expr) {
    this.dielectric_constraints = false;
    this.castellated_pads = false;
    this.edge_plating = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("stackup"),
        P.pair("copper_finish", T.string),
        P.pair("dielectric_constraints", T.boolean),
        P.pair("edge_connector", T.string),
        P.pair("castellated_pads", T.boolean),
        P.pair("edge_plating", T.boolean),
        P.collection("layers", "layer", T.item(StackupLayer))
      )
    );
  }
  static {
    __name(this, "Stackup");
  }
};
var StackupLayer = class {
  static {
    __name(this, "StackupLayer");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("layer"),
        P.positional("name", T.string),
        P.pair("type", T.string),
        P.pair("color", T.string),
        P.pair("thickness", T.number),
        P.pair("material", T.string),
        P.pair("epsilon_r", T.number),
        P.pair("loss_tangent", T.number)
      )
    );
  }
};
var Dimension = class {
  constructor(expr, parent) {
    this.parent = parent;
    this.locked = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("dimension"),
        P.atom("locked"),
        P.pair("type", T.string),
        P.pair("layer", T.string),
        P.pair("tstamp", T.string),
        P.pair("uuid", T.string),
        P.list("pts", T.vec2),
        P.pair("height", T.number),
        P.pair("orientation", T.number),
        P.pair("leader_length", T.number),
        P.item("gr_text", GrText, this),
        P.item("format", DimensionFormat),
        P.item("style", DimensionStyle)
      )
    );
  }
  static {
    __name(this, "Dimension");
  }
  resolve_text_var(name) {
    return this.parent.resolve_text_var(name);
  }
  get start() {
    return this.pts.at(0) ?? new Vec2(0, 0);
  }
  get end() {
    return this.pts.at(-1) ?? new Vec2(0, 0);
  }
  get unique_id() {
    return this.uuid ?? this.tstamp;
  }
};
var DimensionFormat = class {
  constructor(expr) {
    this.suppress_zeroes = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("format"),
        P.pair("prefix", T.string),
        P.pair("suffix", T.string),
        P.pair("units", T.number),
        P.pair("units_format", T.number),
        P.pair("precision", T.number),
        P.pair("override_value", T.string),
        P.atom("suppress_zeroes")
      )
    );
  }
  static {
    __name(this, "DimensionFormat");
  }
};
var DimensionStyle = class {
  static {
    __name(this, "DimensionStyle");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("style"),
        P.pair("thickness", T.number),
        P.pair("arrow_length", T.number),
        P.pair("text_position_mode", T.number),
        P.pair("extension_height", T.number),
        P.pair("text_frame", T.number),
        P.pair("extension_offset", T.number),
        P.atom("keep_text_aligned")
      )
    );
  }
};
var Footprint = class {
  constructor(expr, parent) {
    this.parent = parent;
    this.locked = false;
    this.placed = false;
    this.attr = {
      through_hole: false,
      smd: false,
      virtual: false,
      board_only: false,
      exclude_from_pos_files: false,
      exclude_from_bom: false,
      allow_solder_mask_bridges: false,
      allow_missing_courtyard: false
    };
    this.properties = {};
    this.drawings = [];
    this.pads = [];
    this.#pads_by_number = /* @__PURE__ */ new Map();
    this.zones = [];
    this.models = [];
    this.embedded_fonts = false;
    this.embedded_files = [];
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("footprint"),
        P.positional("library_link", T.string),
        P.pair("version", T.number),
        P.pair("generator", T.string),
        P.atom("locked"),
        P.atom("placed"),
        P.pair("layer", T.string),
        P.pair("tedit", T.string),
        P.pair("tstamp", T.string),
        P.pair("uuid", T.string),
        P.pair("sheetname", T.string),
        P.pair("sheetfile", T.string),
        P.item("at", At),
        P.pair("descr", T.string),
        P.pair("tags", T.string),
        P.pair("path", T.string),
        P.pair("autoplace_cost90", T.number),
        P.pair("autoplace_cost180", T.number),
        P.pair("solder_mask_margin", T.number),
        P.pair("solder_paste_margin", T.number),
        P.pair("solder_paste_ratio", T.number),
        P.pair("clearance", T.number),
        P.pair("zone_connect", T.number),
        P.pair("thermal_width", T.number),
        P.pair("thermal_gap", T.number),
        P.pair("net_tie_pad_groups", T.string),
        P.object(
          "attr",
          this.attr,
          P.atom("through_hole"),
          P.atom("smd"),
          P.atom("virtual"),
          P.atom("board_only"),
          P.atom("exclude_from_pos_files"),
          P.atom("exclude_from_bom"),
          P.atom("allow_solder_mask_bridges"),
          P.atom("allow_missing_courtyard")
        ),
        P.dict("properties", "property", T.item(SymbolProperty, this)),
        P.collection("drawings", "fp_line", T.item(FpLine, this)),
        P.collection("drawings", "fp_circle", T.item(FpCircle, this)),
        P.collection("drawings", "fp_arc", T.item(FpArc, this)),
        P.collection("drawings", "fp_poly", T.item(FpPoly, this)),
        P.collection("drawings", "fp_rect", T.item(FpRect, this)),
        P.collection("drawings", "fp_text", T.item(FpText, this)),
        P.collection("zones", "zone", T.item(Zone, this)),
        P.collection("models", "model", T.item(Model)),
        P.collection("pads", "pad", T.item(Pad, this)),
        P.pair("embedded_fonts", T.boolean),
        P.list("embedded_files", T.item(EmbeddedFile))
      )
    );
    for (const pad of this.pads) {
      this.#pads_by_number.set(pad.number, pad);
    }
    for (const d of this.drawings) {
      if (!(d instanceof FpText)) {
        continue;
      }
      if (d.type == "reference") {
        this.reference = d.text;
      }
      if (d.type == "value") {
        this.value = d.text;
      }
    }
    for (const [prop_name, prop] of Object.entries(this.properties)) {
      if (this.reference === void 0 && prop_name == "Reference") {
        this.reference = prop.value;
      }
      if (this.value === void 0 && prop_name == "Value") {
        this.value = prop.value;
      }
    }
  }
  static {
    __name(this, "Footprint");
  }
  #pads_by_number;
  #bbox;
  get unique_id() {
    return this.uuid ?? this.tstamp;
  }
  *items() {
    yield* this.drawings ?? [];
    yield* this.zones ?? [];
    yield* this.pads.values() ?? [];
    yield* Object.values(this.properties).filter(
      (prop) => prop.has_symbol_prop
    );
  }
  resolve_text_var(name) {
    switch (name) {
      case "REFERENCE":
        return this.reference;
      case "VALUE":
        return this.value;
      case "LAYER":
        return this.layer;
      case "FOOTPRINT_LIBRARY":
        return this.library_link.split(":").at(0);
      case "FOOTPRINT_NAME":
        return this.library_link.split(":").at(-1);
    }
    const pad_expr = /^(NET_NAME|NET_CLASS|PIN_NAME)\(.+?\)$/.exec(name);
    if (pad_expr?.length == 3) {
      const [_, expr_type, pad_name] = pad_expr;
      switch (expr_type) {
        case "NET_NAME":
          return this.pad_by_number(pad_name)?.net.number.toString();
        case "NET_CLASS":
          return this.pad_by_number(pad_name)?.net.name;
        case "PIN_NAME":
          return this.pad_by_number(pad_name)?.pinfunction;
      }
    }
    if (this.properties[name] !== void 0) {
      return this.properties[name].value;
    }
    return this.parent.resolve_text_var(name);
  }
  pad_by_number(number) {
    return this.#pads_by_number.get(number);
  }
  /**
   * Get the nominal bounding box for this footprint.
   *
   * This does not take into account text drawings.
   */
  get bbox() {
    if (!this.#bbox) {
      let bbox = new BBox(
        this.at.position.x - 0.25,
        this.at.position.y - 0.25,
        0.5,
        0.5
      );
      const matrix = Matrix3.translation(
        this.at.position.x,
        this.at.position.y
      ).rotate_self(Angle.deg_to_rad(this.at.rotation));
      for (const item of this.drawings) {
        if (item instanceof FpText || item instanceof SymbolProperty) {
          continue;
        }
        bbox = BBox.combine([bbox, item.bbox.transform(matrix)]);
      }
      bbox.context = this;
      this.#bbox = bbox;
    }
    return this.#bbox;
  }
};
var SymbolProperty = class {
  constructor(expr, parent) {
    this.parent = parent;
    // symbol properties
    // https://dev-docs.kicad.org/en/file-formats/sexpr-intro/index.html#_symbol_properties
    this.id = 0;
    this.unlocked = false;
    this.hide = false;
    this.at = new At();
    this.effects = new Effects();
    this.layer = "F.SilkS";
    const is_newer = expr instanceof Array && expr.length > 3;
    if (is_newer) {
      this.has_symbol_prop = true;
      Object.assign(
        this,
        parse_expr(
          expr,
          P.positional("value", T.string),
          P.pair("id", T.number),
          P.item("at", At),
          P.pair("layer", T.string),
          P.pair("uuid", T.string),
          P.atom("unlocked"),
          P.atom("hide"),
          P.item("effects", Effects)
        )
      );
    } else {
      this.has_symbol_prop = false;
      Object.assign(
        this,
        parse_expr(expr, P.positional("value", T.string))
      );
    }
  }
  static {
    __name(this, "SymbolProperty");
  }
  get shown_text() {
    return expand_text_vars(this.value, this.parent);
  }
  get unique_id() {
    return this.uuid;
  }
};
var GraphicItem = class {
  constructor() {
    this.locked = false;
    this.stroke = Stroke.default_value();
  }
  static {
    __name(this, "GraphicItem");
  }
  get unique_id() {
    return this.uuid ?? this.tstamp;
  }
  get stroke_params() {
    let pcb = void 0;
    if (this.parent instanceof KicadPCB) {
      pcb = this.parent;
    } else if (this.parent instanceof Footprint) {
      pcb = this.parent.parent;
    }
    const plot_cfg = pcb?.setup?.pcbplotparams;
    return {
      stroke: this.stroke,
      dashed_line_gap_ratio: plot_cfg?.dashed_line_gap_ratio ?? 3,
      dashed_line_dash_ratio: plot_cfg?.dashed_line_dash_ratio ?? 12
    };
  }
  /**
   * Get the nominal bounding box for the item. This does not include any
   * stroke or other expansion.
   */
  get bbox() {
    return new BBox(0, 0, 0, 0);
  }
};
var Line = class extends GraphicItem {
  constructor(expr, parent) {
    super();
    this.parent = parent;
    const static_this = this.constructor;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start(static_this.expr_start),
        P.atom("locked"),
        P.pair("layer", T.string),
        P.vec2("start"),
        P.vec2("end"),
        P.pair("width", T.number),
        P.pair("uuid", T.string),
        P.pair("tstamp", T.string),
        P.item("stroke", Stroke)
      )
    );
    this.width ??= this.stroke?.width || 0;
  }
  static {
    __name(this, "Line");
  }
  static {
    this.expr_start = "unset";
  }
  get bbox() {
    return BBox.from_points([this.start, this.end]);
  }
};
var GrLine = class extends Line {
  static {
    __name(this, "GrLine");
  }
  static {
    this.expr_start = "gr_line";
  }
};
var FpLine = class extends Line {
  static {
    __name(this, "FpLine");
  }
  static {
    this.expr_start = "fp_line";
  }
};
var Circle2 = class extends GraphicItem {
  constructor(expr, parent) {
    super();
    this.parent = parent;
    const static_this = this.constructor;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start(static_this.expr_start),
        P.atom("locked"),
        P.vec2("center"),
        P.vec2("end"),
        P.pair("width", T.number),
        P.pair("fill", T.string),
        P.pair("layer", T.string),
        P.pair("uuid", T.string),
        P.pair("tstamp", T.string),
        P.item("stroke", Stroke)
      )
    );
    this.width ??= this.stroke?.width || 0;
  }
  static {
    __name(this, "Circle");
  }
  static {
    this.expr_start = "unset";
  }
  get bbox() {
    const radius = this.center.sub(this.end).magnitude;
    const radial = new Vec2(radius, radius);
    return BBox.from_points([
      this.center.sub(radial),
      this.center.add(radial)
    ]);
  }
};
var GrCircle = class extends Circle2 {
  static {
    __name(this, "GrCircle");
  }
  static {
    this.expr_start = "gr_circle";
  }
};
var FpCircle = class extends Circle2 {
  static {
    __name(this, "FpCircle");
  }
  static {
    this.expr_start = "fp_circle";
  }
};
var Arc3 = class extends GraphicItem {
  constructor(expr, parent) {
    super();
    this.parent = parent;
    const static_this = this.constructor;
    const parsed = parse_expr(
      expr,
      P.start(static_this.expr_start),
      P.atom("locked"),
      P.pair("layer", T.string),
      P.vec2("start"),
      P.vec2("mid"),
      P.vec2("end"),
      P.pair("angle", T.number),
      P.pair("width", T.number),
      P.pair("uuid", T.string),
      P.pair("tstamp", T.string),
      P.item("stroke", Stroke)
    );
    if (parsed["angle"] !== void 0) {
      const angle = Angle.from_degrees(parsed["angle"]).normalize720();
      const center = parsed["start"];
      let start = parsed["end"];
      let end = angle.negative().rotate_point(start, center);
      if (angle.degrees < 0) {
        [start, end] = [end, start];
      }
      this.#arc = Arc.from_center_start_end(
        center,
        start,
        end,
        parsed["width"]
      );
      parsed["start"] = this.#arc.start_point;
      parsed["mid"] = this.#arc.mid_point;
      parsed["end"] = this.#arc.end_point;
      delete parsed["angle"];
    } else {
      this.#arc = Arc.from_three_points(
        parsed["start"],
        parsed["mid"],
        parsed["end"],
        parsed["width"]
      );
    }
    Object.assign(this, parsed);
    this.width ??= this.stroke?.width ?? this.#arc.width;
    this.#arc.width = this.width;
  }
  static {
    __name(this, "Arc");
  }
  static {
    this.expr_start = "unset";
  }
  #arc;
  get arc() {
    return this.#arc;
  }
  get bbox() {
    return this.arc.bbox;
  }
};
var GrArc = class extends Arc3 {
  static {
    __name(this, "GrArc");
  }
  static {
    this.expr_start = "gr_arc";
  }
};
var FpArc = class extends Arc3 {
  static {
    __name(this, "FpArc");
  }
  static {
    this.expr_start = "fp_arc";
  }
};
var PolyArc = class {
  static {
    __name(this, "PolyArc");
  }
  #arc;
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("arc"),
        P.vec2("start"),
        P.vec2("mid"),
        P.vec2("end")
      )
    );
    this.#arc = Arc.from_three_points(this.start, this.mid, this.end);
  }
  get arc() {
    return this.#arc;
  }
  get bbox() {
    return this.#arc.bbox;
  }
};
var Poly = class extends GraphicItem {
  constructor(expr, parent) {
    super();
    this.parent = parent;
    const static_this = this.constructor;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start(static_this.expr_start),
        P.atom("locked"),
        P.pair("layer", T.string),
        P.atom("island"),
        P.list(
          "pts",
          T.choice(["xy", T.vec2], ["arc", T.item(PolyArc)])
        ),
        P.pair("width", T.number),
        P.pair("fill", T.string),
        P.pair("uuid", T.string),
        P.pair("tstamp", T.string),
        P.item("stroke", Stroke)
      )
    );
    this.width ??= this.stroke?.width || 0;
    this.#polyline_pts = this.pts.flatMap((pt) => {
      if (pt instanceof Vec2) {
        return [pt];
      } else {
        return pt.arc.to_polyline();
      }
    });
  }
  static {
    __name(this, "Poly");
  }
  static {
    this.expr_start = "polygon";
  }
  #polyline_pts;
  get polyline() {
    return this.#polyline_pts;
  }
  get bbox() {
    return BBox.from_points(this.#polyline_pts);
  }
};
var FilledPolygon = class extends Poly {
  static {
    __name(this, "FilledPolygon");
  }
  static {
    this.expr_start = "filled_polygon";
  }
};
var GrPoly = class extends Poly {
  static {
    __name(this, "GrPoly");
  }
  static {
    this.expr_start = "gr_poly";
  }
};
var FpPoly = class extends Poly {
  static {
    __name(this, "FpPoly");
  }
  static {
    this.expr_start = "fp_poly";
  }
};
var Rect = class extends GraphicItem {
  constructor(expr, parent) {
    super();
    this.parent = parent;
    const static_this = this.constructor;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start(static_this.expr_start),
        P.atom("locked"),
        P.vec2("start"),
        P.vec2("end"),
        P.pair("layer", T.string),
        P.pair("width", T.number),
        P.pair("fill", T.string),
        P.pair("uuid", T.string),
        P.pair("tstamp", T.string),
        P.item("stroke", Stroke)
      )
    );
    this.width ??= this.stroke?.width || 0;
  }
  static {
    __name(this, "Rect");
  }
  static {
    this.expr_start = "rect";
  }
  get bbox() {
    return BBox.from_points([this.start, this.end]);
  }
};
var GrRect = class extends Rect {
  static {
    __name(this, "GrRect");
  }
  static {
    this.expr_start = "gr_rect";
  }
};
var FpRect = class extends Rect {
  static {
    __name(this, "FpRect");
  }
  static {
    this.expr_start = "fp_rect";
  }
};
var TextRenderCache = class {
  static {
    __name(this, "TextRenderCache");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("render_cache"),
        P.positional("text", T.string),
        P.positional("angle", T.number),
        P.collection("polygons", "polygon", T.item(Poly))
      )
    );
    for (const poly of this.polygons) {
      poly.fill = "solid";
    }
  }
};
var Text = class {
  constructor() {
    this.unlocked = false;
    this.hide = false;
    this.effects = new Effects();
  }
  static {
    __name(this, "Text");
  }
  static {
    this.common_expr_defs = [
      P.item("at", At),
      P.atom("hide"),
      P.atom("unlocked"),
      P.object(
        "layer",
        {},
        P.positional("name", T.string),
        P.atom("knockout")
      ),
      P.pair("tstamp", T.string),
      P.pair("uuid", T.string),
      P.item("effects", Effects),
      P.item("render_cache", TextRenderCache)
    ];
  }
  get shown_text() {
    return expand_text_vars(this.text, this.parent);
  }
  get unique_id() {
    return this.uuid ?? this.tstamp;
  }
};
var FpText = class extends Text {
  constructor(expr, parent) {
    super();
    this.parent = parent;
    this.locked = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("fp_text"),
        P.atom("locked"),
        P.positional("type", T.string),
        P.positional("text", T.string),
        ...Text.common_expr_defs
      )
    );
  }
  static {
    __name(this, "FpText");
  }
};
var GrText = class extends Text {
  constructor(expr, parent) {
    super();
    this.parent = parent;
    this.locked = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("gr_text"),
        P.atom("locked"),
        P.positional("text", T.string),
        ...Text.common_expr_defs
      )
    );
  }
  static {
    __name(this, "GrText");
  }
};
var Pad = class {
  constructor(expr, parent) {
    this.parent = parent;
    // I hate this
    this.type = "thru_hole";
    this.locked = false;
    this.remove_unused_layers = false;
    const parsed = parse_expr(
      expr,
      P.start("pad"),
      P.positional("number", T.string),
      P.positional("type", T.string),
      P.positional("shape", T.string),
      P.item("at", At),
      P.atom("locked"),
      P.vec2("size"),
      P.vec2("rect_delta"),
      P.list("layers", T.string),
      P.pair("roundrect_rratio", T.number),
      P.pair("chamfer_ratio", T.number),
      P.expr(
        "chamfer",
        T.object(
          {},
          P.atom("top_right"),
          P.atom("top_left"),
          P.atom("bottom_right"),
          P.atom("bottom_left")
        )
      ),
      P.pair("pinfunction", T.string),
      P.pair("pintype", T.string),
      P.pair("solder_mask_margin", T.number),
      P.pair("solder_paste_margin", T.number),
      P.pair("solder_paste_margin_ratio", T.number),
      P.pair("clearance", T.number),
      P.pair("thermal_width", T.number),
      P.pair("thermal_gap", T.number),
      P.pair("thermal_bridge_angle", T.number),
      P.pair("zone_connect", T.number),
      P.pair("tstamp", T.string),
      P.pair("uuid", T.string),
      P.pair("remove_unused_layers", T.boolean),
      P.item("drill", PadDrill),
      P.item("net", Net),
      P.item("options", PadOptions),
      P.expr("primitives", (obj, name, expr2) => {
        const parsed2 = parse_expr(
          expr2,
          P.start("primitives"),
          P.collection("items", "gr_line", T.item(GrLine, this)),
          P.collection("items", "gr_circle", T.item(GrCircle, this)),
          P.collection("items", "gr_arc", T.item(GrArc, this)),
          P.collection("items", "gr_rect", T.item(GrRect, this)),
          P.collection("items", "gr_poly", T.item(GrPoly, this))
        );
        return parsed2?.["items"];
      })
    );
    Object.assign(this, parsed);
  }
  static {
    __name(this, "Pad");
  }
  get unique_id() {
    return this.uuid ?? this.tstamp;
  }
  get netname() {
    return this.net?.name;
  }
};
var PadDrill = class {
  constructor(expr) {
    this.oval = false;
    this.diameter = 0;
    this.width = 0;
    this.offset = new Vec2(0, 0);
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("drill"),
        P.atom("oval"),
        P.positional("diameter", T.number),
        P.positional("width", T.number),
        P.vec2("offset")
      )
    );
  }
  static {
    __name(this, "PadDrill");
  }
};
var PadOptions = class {
  static {
    __name(this, "PadOptions");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("options"),
        P.pair("clearance", T.string),
        P.pair("anchor", T.string)
      )
    );
  }
};
var Model = class {
  constructor(expr) {
    this.hide = false;
    this.opacity = 1;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("model"),
        P.positional("filename", T.string),
        P.atom("hide"),
        P.pair("opacity", T.number),
        P.object("offset", {}, P.list("xyz", T.number)),
        P.object("scale", {}, P.list("xyz", T.number)),
        P.object("rotate", {}, P.list("xyz", T.number))
      )
    );
  }
  static {
    __name(this, "Model");
  }
};
var Group = class {
  constructor(expr) {
    this.locked = false;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("group"),
        P.positional("name", T.string),
        P.atom("locked"),
        P.pair("id", T.string),
        P.pair("uuid", T.string),
        P.list("members", T.string)
      )
    );
  }
  static {
    __name(this, "Group");
  }
  get unique_id() {
    return this.uuid ?? this.id;
  }
};

// src/hurt/kicanvas/kicad/schematic.ts
var DefaultValues = {
  /* The size of the rectangle indicating an unconnected wire or label */
  dangling_symbol_size: 0.3048,
  // 12 mils
  /* The size of the rectangle indicating a connected, unselected wire end */
  unselected_end_size: 0.1016,
  // 4 mils
  pin_length: 2.54,
  // 100 mils
  pinsymbol_size: 0.635,
  // 25 mils
  pinnum_size: 1.27,
  // 50 mils
  pinname_size: 1.27,
  // 50 mils
  selection_thickness: 0.0762,
  // 3 mils
  line_width: 0.1524,
  // 6 mils
  wire_width: 0.1524,
  // 6 mils
  bus_width: 0.3048,
  // 12 mils
  noconnect_size: 1.2192,
  // 48 mils
  junction_diameter: 0.9144,
  // 36 mils
  target_pin_radius: 0.381,
  // 15 mils
  /* The default bus and wire entry size. */
  sch_entry_size: 2.54,
  // 100 mils
  text_size: 1.27,
  // 50 mils
  /* Ratio of the font height to the baseline of the text above the wire. */
  text_offset_ratio: 0.15,
  // unitless ratio
  /* Ratio of the font height to space around global labels */
  label_size_ratio: 0.375,
  // unitless ratio
  /* The offset of the pin name string from the end of the pin in mils. */
  pin_name_offset: 0.508
  // 20 mils
};
var KicadSch = class {
  constructor(filename, expr) {
    this.filename = filename;
    this.title_block = new TitleBlock();
    this.wires = [];
    this.buses = [];
    this.bus_entries = [];
    this.bus_aliases = [];
    this.junctions = [];
    this.net_labels = [];
    this.global_labels = [];
    this.hierarchical_labels = [];
    this.symbols = /* @__PURE__ */ new Map();
    this.no_connects = [];
    this.drawings = [];
    this.rule_areas = [];
    this.netclass_flags = [];
    this.images = [];
    this.sheets = [];
    this.embedded_fonts = false;
    this.embedded_files = [];
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("kicad_sch"),
        P.pair("version", T.number),
        P.pair("generator", T.string),
        P.pair("generator_version", T.string),
        P.pair("uuid", T.string),
        P.item("paper", Paper),
        P.item("title_block", TitleBlock),
        P.item("lib_symbols", LibSymbols, this),
        P.collection("wires", "wire", T.item(Wire)),
        P.collection("buses", "bus", T.item(Bus)),
        P.collection("bus_entries", "bus_entry", T.item(BusEntry)),
        P.collection("bus_aliases", "bus_alias", T.item(BusAlias)),
        P.collection("junctions", "junction", T.item(Junction)),
        P.collection("no_connects", "no_connect", T.item(NoConnect)),
        P.collection("net_labels", "label", T.item(NetLabel)),
        P.collection(
          "global_labels",
          "global_label",
          T.item(GlobalLabel, this)
        ),
        P.collection(
          "hierarchical_labels",
          "hierarchical_label",
          T.item(HierarchicalLabel, this)
        ),
        P.mapped_collection(
          "symbols",
          "symbol",
          (p) => p.uuid,
          T.item(SchematicSymbol, this)
        ),
        P.collection("drawings", "polyline", T.item(Polyline2, this)),
        P.collection("drawings", "rectangle", T.item(Rectangle, this)),
        P.collection("drawings", "arc", T.item(Arc4, this)),
        P.collection("drawings", "text", T.item(Text2, this)),
        P.collection("drawings", "circle", T.item(Circle3, this)),
        P.collection("rule_areas", "rule_area", T.item(RuleArea, this)),
        P.collection(
          "netclass_flags",
          "netclass_flag",
          T.item(DirectiveLabel, this)
        ),
        P.collection("images", "image", T.item(Image)),
        P.item("sheet_instances", SheetInstances),
        P.item("symbol_instances", SymbolInstances),
        P.collection("sheets", "sheet", T.item(SchematicSheet, this)),
        P.pair("embedded_fonts", T.boolean),
        P.list("embedded_files", T.item(EmbeddedFile))
      )
    );
    this.update_hierarchical_data();
  }
  static {
    __name(this, "KicadSch");
  }
  update_hierarchical_data(path) {
    path ??= ``;
    const root_symbol_instances = this.project?.root_schematic_page?.document?.symbol_instances;
    const global_symbol_instances = this.symbol_instances;
    for (const s of this.symbols.values()) {
      const symbol_path = `${path}/${s.uuid}`;
      const instance_data = root_symbol_instances?.get(symbol_path) ?? global_symbol_instances?.get(symbol_path) ?? s.instances.get(path);
      if (!instance_data) {
        continue;
      }
      s.reference = instance_data.reference ?? s.reference;
      s.value = instance_data.value ?? s.value;
      s.footprint = instance_data.footprint ?? s.footprint;
      s.unit = instance_data.unit ?? s.unit;
    }
    const root_sheet_instances = this.project?.root_schematic_page?.document?.sheet_instances;
    const global_sheet_instances = this.sheet_instances;
    for (const s of this.sheets) {
      const sheet_path = `${path}/${s.uuid}`;
      const instance_data = root_sheet_instances?.get(sheet_path) ?? global_sheet_instances?.get(sheet_path) ?? s.instances.get(path);
      if (!instance_data) {
        continue;
      }
      s.page = instance_data.page;
      s.path = instance_data.path;
      if (!s.instances.size) {
        const inst = new SchematicSheetInstance();
        inst.page = instance_data.page;
        inst.path = instance_data.path;
        s.instances.set("", inst);
      }
    }
  }
  *items() {
    yield* this.wires;
    yield* this.buses;
    yield* this.bus_entries;
    yield* this.junctions;
    yield* this.net_labels;
    yield* this.global_labels;
    yield* this.netclass_flags;
    yield* this.hierarchical_labels;
    yield* this.no_connects;
    yield* this.symbols.values();
    yield* this.drawings;
    yield* this.rule_areas;
    yield* this.images;
    yield* this.sheets;
  }
  find_symbol(uuid_or_ref) {
    if (this.symbols.has(uuid_or_ref)) {
      return this.symbols.get(uuid_or_ref);
    }
    for (const sym of this.symbols.values()) {
      if (sym.uuid == uuid_or_ref || sym.reference == uuid_or_ref) {
        return sym;
      }
    }
    return null;
  }
  find_sheet(uuid) {
    for (const sheet of this.sheets) {
      if (sheet.uuid == uuid) {
        return sheet;
      }
    }
    return null;
  }
  resolve_text_var(name) {
    if (name == "FILENAME") {
      return this.filename;
    }
    if (name.includes(":")) {
      const [uuid, field_name] = name.split(":");
      const symbol = this.symbols.get(uuid);
      if (symbol) {
        return symbol.resolve_text_var(field_name);
      }
    }
    return this.title_block.resolve_text_var(name);
  }
};
var Fill = class {
  static {
    __name(this, "Fill");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("fill"),
        P.pair("type", T.string),
        P.color()
      )
    );
  }
};
var GraphicItem2 = class {
  constructor(parent) {
    this.private = false;
    this.parent = parent;
  }
  static {
    __name(this, "GraphicItem");
  }
  get stroke_params() {
    return {
      stroke: this.stroke ?? Stroke.default_value(),
      dashed_line_gap_ratio: 3,
      dashed_line_dash_ratio: 12
    };
  }
  static {
    this.common_expr_defs = [
      P.atom("private"),
      P.item("stroke", Stroke),
      P.item("fill", Fill),
      P.pair("uuid", T.string)
    ];
  }
};
var Wire = class {
  static {
    __name(this, "Wire");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("wire"),
        P.list("pts", T.vec2),
        P.item("stroke", Stroke),
        P.pair("uuid", T.string)
      )
    );
  }
};
var Bus = class {
  static {
    __name(this, "Bus");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("bus"),
        P.list("pts", T.vec2),
        P.item("stroke", Stroke),
        P.pair("uuid", T.string)
      )
    );
  }
};
var BusEntry = class {
  static {
    __name(this, "BusEntry");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("bus_entry"),
        P.item("at", At),
        P.vec2("size"),
        P.item("stroke", Stroke),
        P.pair("uuid", T.string)
      )
    );
  }
};
var BusAlias = class {
  constructor(expr) {
    this.members = [];
    Object.assign(
      this,
      parse_expr(expr, P.start("bus_alias"), P.list("members", T.string))
    );
  }
  static {
    __name(this, "BusAlias");
  }
};
var Junction = class {
  static {
    __name(this, "Junction");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("junction"),
        P.item("at", At),
        P.pair("diameter", T.number),
        P.color(),
        P.pair("uuid", T.string)
      )
    );
  }
};
var NoConnect = class {
  static {
    __name(this, "NoConnect");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("no_connect"),
        P.item("at", At),
        P.pair("uuid", T.string)
      )
    );
  }
};
var Arc4 = class extends GraphicItem2 {
  static {
    __name(this, "Arc");
  }
  constructor(expr, parent) {
    super(parent);
    const parsed = parse_expr(
      expr,
      P.start("arc"),
      P.vec2("start"),
      P.vec2("mid"),
      P.vec2("end"),
      P.object(
        "radius",
        {},
        P.start("radius"),
        P.vec2("at"),
        P.pair("length"),
        P.vec2("angles")
      ),
      ...GraphicItem2.common_expr_defs
    );
    if (parsed["radius"]?.["length"]) {
      const arc2 = Arc.from_center_start_end(
        parsed["radius"]["at"],
        parsed["end"],
        parsed["start"],
        1
      );
      if (arc2.arc_angle.degrees > 180) {
        [arc2.start_angle, arc2.end_angle] = [
          arc2.end_angle,
          arc2.start_angle
        ];
      }
      parsed["start"] = arc2.start_point;
      parsed["mid"] = arc2.mid_point;
      parsed["end"] = arc2.end_point;
    }
    delete parsed["radius"];
    Object.assign(this, parsed);
  }
};
var Bezier = class extends GraphicItem2 {
  static {
    __name(this, "Bezier");
  }
  constructor(expr, parent) {
    super(parent);
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("bezier"),
        P.list("pts", T.vec2),
        ...GraphicItem2.common_expr_defs
      )
    );
  }
  get start() {
    return this.pts[0];
  }
  get c1() {
    return this.pts[1];
  }
  get c2() {
    return this.pts[2];
  }
  get end() {
    return this.pts[3];
  }
};
var Circle3 = class extends GraphicItem2 {
  static {
    __name(this, "Circle");
  }
  constructor(expr, parent) {
    super(parent);
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("circle"),
        P.vec2("center"),
        P.pair("radius", T.number),
        ...GraphicItem2.common_expr_defs
      )
    );
  }
};
var Polyline2 = class extends GraphicItem2 {
  static {
    __name(this, "Polyline");
  }
  constructor(expr, parent) {
    super(parent);
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("polyline"),
        P.list("pts", T.vec2),
        ...GraphicItem2.common_expr_defs
      )
    );
  }
};
var Rectangle = class extends GraphicItem2 {
  static {
    __name(this, "Rectangle");
  }
  constructor(expr, parent) {
    super(parent);
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("rectangle"),
        P.vec2("start"),
        P.vec2("end"),
        ...GraphicItem2.common_expr_defs
      )
    );
  }
};
var Image = class {
  static {
    __name(this, "Image");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("image"),
        P.item("at", At),
        P.pair("data", T.string),
        P.pair("uuid", T.string)
      )
    );
  }
};
var Text2 = class {
  constructor(expr, parent) {
    this.parent = parent;
    this.private = false;
    this.effects = new Effects();
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("text"),
        P.positional("text"),
        P.item("at", At),
        P.item("effects", Effects),
        P.pair("uuid", T.string)
      )
    );
    if (this.text.endsWith("\n")) {
      this.text = this.text.slice(0, this.text.length - 1);
    }
  }
  static {
    __name(this, "Text");
  }
  get shown_text() {
    return expand_text_vars(this.text, this.parent);
  }
};
var LibText = class extends Text2 {
  constructor(expr, parent) {
    super(expr, parent);
    this.parent = parent;
    if (parent instanceof LibSymbol || parent instanceof SchematicSymbol) {
      this.at.rotation /= 10;
    }
  }
  static {
    __name(this, "LibText");
  }
};
var TextBox = class extends GraphicItem2 {
  constructor(expr, parent) {
    super(parent);
    this.effects = new Effects();
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("text"),
        P.positional("text"),
        P.item("at", At),
        P.vec2("size"),
        P.item("effects", Effects),
        ...GraphicItem2.common_expr_defs
      )
    );
  }
  static {
    __name(this, "TextBox");
  }
};
var Label = class {
  constructor() {
    this.private = false;
    this.at = new At();
    this.effects = new Effects();
    this.fields_autoplaced = false;
  }
  static {
    __name(this, "Label");
  }
  static {
    this.common_expr_defs = [
      P.positional("text"),
      P.item("at", At),
      P.item("effects", Effects),
      P.atom("fields_autoplaced"),
      P.pair("uuid", T.string)
    ];
  }
  get shown_text() {
    return unescape_string(this.text);
  }
};
var NetLabel = class extends Label {
  static {
    __name(this, "NetLabel");
  }
  constructor(expr) {
    super();
    Object.assign(
      this,
      parse_expr(expr, P.start("label"), ...Label.common_expr_defs)
    );
  }
};
var GlobalLabel = class extends Label {
  constructor(expr) {
    super();
    this.shape = "input";
    this.properties = [];
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("global_label"),
        ...Label.common_expr_defs,
        P.pair("shape", T.string),
        P.collection("properties", "property", T.item(Property2))
      )
    );
  }
  static {
    __name(this, "GlobalLabel");
  }
};
var HierarchicalLabel = class extends Label {
  constructor(expr) {
    super();
    this.shape = "input";
    if (expr) {
      Object.assign(
        this,
        parse_expr(
          expr,
          P.start("hierarchical_label"),
          ...Label.common_expr_defs,
          P.pair("shape", T.string)
        )
      );
    }
  }
  static {
    __name(this, "HierarchicalLabel");
  }
};
var DirectiveLabel = class extends Label {
  constructor(expr, parent) {
    super();
    this.parent = parent;
    this.properties = [];
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("netclass_flag"),
        ...Label.common_expr_defs,
        P.pair("shape", T.string),
        P.pair("length", T.number),
        P.collection("properties", "property", T.item(Property2, this))
      )
    );
  }
  static {
    __name(this, "DirectiveLabel");
  }
};
var LibSymbols = class {
  constructor(expr, parent) {
    this.parent = parent;
    this.symbols = [];
    this.#symbols_by_name = /* @__PURE__ */ new Map();
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("lib_symbols"),
        P.collection("symbols", "symbol", T.item(LibSymbol, parent))
      )
    );
    for (const symbol of this.symbols) {
      this.#symbols_by_name.set(symbol.name, symbol);
    }
  }
  static {
    __name(this, "LibSymbols");
  }
  #symbols_by_name;
  by_name(name) {
    return this.#symbols_by_name.get(name);
  }
};
var LibSymbol = class _LibSymbol {
  constructor(expr, parent) {
    this.parent = parent;
    this.power = false;
    this.pin_numbers = { hide: false };
    this.pin_names = {
      offset: DefaultValues.pin_name_offset,
      hide: false
    };
    this.in_bom = false;
    this.on_board = false;
    this.in_pos_files = true;
    this.exclude_from_sim = false;
    this.duplicate_pin_numbers_are_jumpers = false;
    this.properties = /* @__PURE__ */ new Map();
    this.children = [];
    this.drawings = [];
    this.pins = [];
    this.units = /* @__PURE__ */ new Map();
    this.embedded_fonts = false;
    this.embedded_files = [];
    this.#pins_by_number = /* @__PURE__ */ new Map();
    this.#properties_by_id = /* @__PURE__ */ new Map();
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("symbol"),
        P.positional("name"),
        P.atom("power"),
        P.object("pin_numbers", this.pin_numbers, P.atom("hide")),
        P.object(
          "pin_names",
          this.pin_names,
          P.pair("offset", T.number),
          P.atom("hide")
        ),
        P.pair("in_bom", T.boolean),
        P.pair("on_board", T.boolean),
        P.pair("in_pos_files", T.boolean),
        P.pair("duplicate_pin_numbers_are_jumpers", T.boolean),
        P.pair("exclude_from_sim", T.boolean),
        P.mapped_collection(
          "properties",
          "property",
          (p) => p.name,
          T.item(Property2, this)
        ),
        P.collection("pins", "pin", T.item(PinDefinition, this)),
        P.collection("children", "symbol", T.item(_LibSymbol, this)),
        P.collection("drawings", "arc", T.item(Arc4, this)),
        P.collection("drawings", "bezier", T.item(Bezier, this)),
        P.collection("drawings", "circle", T.item(Circle3, this)),
        P.collection("drawings", "polyline", T.item(Polyline2, this)),
        P.collection("drawings", "rectangle", T.item(Rectangle, this)),
        P.collection("drawings", "text", T.item(LibText, this)),
        P.collection("drawings", "textbox", T.item(TextBox, this)),
        P.pair("embedded_fonts", T.boolean),
        P.collection("embedded_files", "file", T.item(EmbeddedFile))
      )
    );
    for (const pin of this.pins) {
      this.#pins_by_number.set(pin.number.text, pin);
    }
    for (const property of this.properties.values()) {
      this.#properties_by_id.set(property.id, property);
    }
    for (const child2 of this.children) {
      const unit_num = child2.unit;
      if (unit_num !== null) {
        const list = this.units.get(unit_num) ?? [];
        list.push(child2);
        this.units.set(unit_num, list);
      }
    }
  }
  static {
    __name(this, "LibSymbol");
  }
  #pins_by_number;
  #properties_by_id;
  get root() {
    if (this.parent instanceof _LibSymbol) {
      return this.parent.root;
    }
    return this;
  }
  has_pin(number) {
    return this.#pins_by_number.has(number);
  }
  pin_by_number(number, style = 1) {
    if (this.has_pin(number)) {
      return this.#pins_by_number.get(number);
    }
    for (const child2 of this.children) {
      if ((child2.style == 0 || child2.style == style) && child2.has_pin(number)) {
        return child2.pin_by_number(number);
      }
    }
    throw new Error(
      `No pin numbered ${number} on library symbol ${this.name}`
    );
  }
  has_property_with_id(id) {
    return this.#properties_by_id.has(id);
  }
  property_by_id(id) {
    if (this.#properties_by_id.has(id)) {
      return this.#properties_by_id.get(id);
    }
    for (const child2 of this.children) {
      if (child2.has_property_with_id(id)) {
        return child2.property_by_id(id);
      }
    }
    return null;
  }
  get library_name() {
    if (this.name.includes(":")) {
      return this.name.split(":").at(0);
    }
    return "";
  }
  get library_item_name() {
    if (this.name.includes(":")) {
      return this.name.split(":").at(1);
    }
    return "";
  }
  get unit_count() {
    let count = this.units.size;
    if (this.units.has(0)) {
      count -= 1;
    }
    return count;
  }
  get unit() {
    const parts = this.name.split("_");
    if (parts.length < 3) {
      return 0;
    }
    return parseInt(parts.at(-2), 10);
  }
  get style() {
    const parts = this.name.split("_");
    if (parts.length < 3) {
      return 0;
    }
    return parseInt(parts.at(-1), 10);
  }
  get description() {
    return this.properties.get("ki_description")?.text ?? "";
  }
  get keywords() {
    return this.properties.get("ki_keywords")?.text ?? "";
  }
  get footprint_filters() {
    return this.properties.get("ki_fp_filters")?.text ?? "";
  }
  get units_interchangable() {
    return this.properties.get("ki_locked")?.text ? false : true;
  }
  resolve_text_var(name) {
    return this.parent?.resolve_text_var(name);
  }
};
var Property2 = class {
  constructor(expr, parent) {
    this.parent = parent;
    this.hide = false;
    this.show_name = false;
    this.do_not_autoplace = false;
    const parsed = parse_expr(
      expr,
      P.start("property"),
      P.positional("name", T.string),
      P.positional("text", T.string),
      P.pair("id", T.number),
      P.pair("hide", T.boolean),
      P.item("at", At),
      P.item("effects", Effects),
      P.atom("show_name"),
      P.atom("do_not_autoplace")
    );
    this.#effects = parsed["effects"];
    delete parsed["effects"];
    this.hide = this.hide || (this.#effects?.hide ?? false);
    Object.assign(this, parsed);
  }
  static {
    __name(this, "Property");
  }
  #effects;
  get effects() {
    if (this.#effects) {
      return this.#effects;
    } else if (this.parent instanceof SchematicSymbol) {
      this.#effects = new Effects();
    } else {
      warn(`Couldn't determine Effects for Property ${this.name}`);
    }
    return this.#effects;
  }
  set effects(e) {
    this.#effects = e;
  }
  get shown_text() {
    return expand_text_vars(this.text, this.parent);
  }
};
var PinDefinition = class {
  constructor(expr, parent) {
    this.parent = parent;
    this.hide = false;
    this.name = {
      text: "",
      effects: new Effects()
    };
    this.number = {
      text: "",
      effects: new Effects()
    };
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("pin"),
        P.positional("type", T.string),
        P.positional("shape", T.string),
        P.atom("hide"),
        P.item("at", At),
        P.pair("length", T.number),
        P.object(
          "name",
          this.name,
          P.positional("text", T.string),
          P.item("effects", Effects)
        ),
        P.object(
          "number",
          this.number,
          P.positional("text", T.string),
          P.item("effects", Effects)
        ),
        P.collection("alternates", "alternate", T.item(PinAlternate))
      )
    );
  }
  static {
    __name(this, "PinDefinition");
  }
  get unit() {
    return this.parent.unit;
  }
};
var PinAlternate = class {
  static {
    __name(this, "PinAlternate");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("alternate"),
        P.positional("name"),
        P.positional("type", T.string),
        P.positional("shaped", T.string)
      )
    );
  }
};
var RuleArea = class {
  constructor(expr, parent) {
    this.parent = parent;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("rule_area"),
        P.item("polyline", Polyline2)
      )
    );
  }
  static {
    __name(this, "RuleArea");
  }
};
var SchematicSymbol = class {
  constructor(expr, parent) {
    this.parent = parent;
    this.in_bom = false;
    this.on_board = false;
    this.exclude_from_sim = false;
    this.dnp = false;
    this.fields_autoplaced = false;
    this.properties = /* @__PURE__ */ new Map();
    this.pins = [];
    this.instances = /* @__PURE__ */ new Map();
    const parsed = parse_expr(
      expr,
      P.start("symbol"),
      P.pair("lib_name", T.string),
      P.pair("lib_id", T.string),
      P.item("at", At),
      P.pair("mirror", T.string),
      P.pair("unit", T.number),
      P.pair("convert", T.number),
      P.pair("in_bom", T.boolean),
      P.pair("on_board", T.boolean),
      P.pair("exclude_from_sim", T.boolean),
      P.pair("dnp", T.boolean),
      P.atom("fields_autoplaced"),
      P.pair("uuid", T.string),
      P.mapped_collection(
        "properties",
        "property",
        (p) => p.name,
        T.item(Property2, this)
      ),
      P.collection("pins", "pin", T.item(PinInstance, this)),
      P.object(
        "default_instance",
        this.default_instance,
        P.pair("reference", T.string),
        P.pair("unit", T.string),
        P.pair("value", T.string),
        P.pair("footprint", T.string)
      ),
      // (instances
      //    (project "kit-dev-coldfire-xilinx_5213"
      //      (path "/f5d7a48d-4587-4550-a504-c505ca11d375" (reference "R111") (unit 1))))
      P.object(
        "instances",
        {},
        P.collection(
          "projects",
          "project",
          T.object(
            null,
            P.start("project"),
            P.positional("name", T.string),
            P.collection(
              "paths",
              "path",
              T.object(
                null,
                P.start("path"),
                P.positional("path"),
                P.pair("reference", T.string),
                P.pair("value", T.string),
                P.pair("unit", T.number),
                P.pair("footprint", T.string)
              )
            )
          )
        )
      )
    );
    const parsed_instances = parsed["instances"];
    delete parsed["instances"];
    Object.assign(this, parsed);
    for (const project of parsed_instances?.["projects"] ?? []) {
      for (const path of project?.["paths"] ?? []) {
        const inst = new SchematicSymbolInstance();
        inst.path = path["path"];
        inst.reference = path["reference"];
        inst.value = path["value"];
        inst.unit = path["unit"];
        inst.footprint = path["footprint"];
        this.instances.set(inst.path, inst);
      }
    }
    if (this.get_property_text("Value") == void 0) {
      this.set_property_text("Value", this.default_instance.value);
    }
    if (!this.get_property_text("Footprint") == void 0) {
      this.set_property_text(
        "Footprint",
        this.default_instance.footprint
      );
    }
  }
  static {
    __name(this, "SchematicSymbol");
  }
  get lib_symbol() {
    return this.parent.lib_symbols.by_name(this.lib_name ?? this.lib_id);
  }
  get_property_text(name) {
    return this.properties.get(name)?.text;
  }
  set_property_text(name, val) {
    const prop = this.properties.get(name);
    if (prop) {
      prop.text = val;
    }
  }
  get reference() {
    return this.get_property_text("Reference") ?? "?";
  }
  set reference(val) {
    this.set_property_text("Reference", val);
  }
  get value() {
    return this.get_property_text("Value") ?? "";
  }
  set value(val) {
    this.set_property_text("Value", val);
  }
  get footprint() {
    return this.get_property_text("Footprint") ?? "";
  }
  set footprint(val) {
    this.set_property_text("Footprint", val);
  }
  get unit_suffix() {
    if (!this.unit || this.lib_symbol.unit_count <= 1) {
      return "";
    }
    const A = "A".charCodeAt(0);
    let unit = this.unit;
    let suffix = "";
    do {
      const x = (unit - 1) % 26;
      suffix = String.fromCharCode(A + x) + suffix;
      unit = Math.trunc((unit - x) / 26);
    } while (unit > 0);
    return suffix;
  }
  get unit_pins() {
    return this.pins.filter((pin) => {
      if (this.unit && pin.unit && this.unit != pin.unit) {
        return false;
      }
      return true;
    });
  }
  resolve_text_var(name) {
    if (this.properties.has(name)) {
      return this.properties.get(name)?.shown_text;
    }
    switch (name) {
      case "REFERENCE":
        return this.reference;
      case "VALUE":
        return this.value;
      case "FOOTPRINT":
        return this.footprint;
      case "DATASHEET":
        return this.properties.get("Datasheet")?.name;
      case "FOOTPRINT_LIBRARY":
        return this.footprint.split(":").at(0);
      case "FOOTPRINT_NAME":
        return this.footprint.split(":").at(-1);
      case "UNIT":
        return this.unit_suffix;
      case "SYMBOL_LIBRARY":
        return this.lib_symbol.library_name;
      case "SYMBOL_NAME":
        return this.lib_symbol.library_item_name;
      case "SYMBOL_DESCRIPTION":
        return this.lib_symbol.description;
      case "SYMBOL_KEYWORDS":
        return this.lib_symbol.keywords;
      case "EXCLUDE_FROM_BOM":
        return this.in_bom ? "" : "Excluded from BOM";
      case "EXCLUDE_FROM_BOARD":
        return this.on_board ? "" : "Excluded from board";
      case "DNP":
        return this.dnp ? "DNP" : "";
    }
    return this.parent.resolve_text_var(name);
  }
};
var SchematicSymbolInstance = class {
  static {
    __name(this, "SchematicSymbolInstance");
  }
  constructor() {
  }
};
var PinInstance = class {
  constructor(expr, parent) {
    this.parent = parent;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("pin"),
        P.positional("number", T.string),
        P.pair("uuid", T.string),
        P.pair("alternate", T.string)
      )
    );
  }
  static {
    __name(this, "PinInstance");
  }
  get definition() {
    return this.parent.lib_symbol.pin_by_number(
      this.number,
      this.parent.convert
    );
  }
  get unit() {
    return this.definition.unit;
  }
};
var SheetInstances = class {
  constructor(expr) {
    this.sheet_instances = /* @__PURE__ */ new Map();
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("sheet_instances"),
        P.mapped_collection(
          "sheet_instances",
          "path",
          (obj) => obj.path,
          T.item(SheetInstance)
        )
      )
    );
  }
  static {
    __name(this, "SheetInstances");
  }
  get(key2) {
    return this.sheet_instances.get(key2);
  }
};
var SheetInstance = class {
  static {
    __name(this, "SheetInstance");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        // note: start is "path"
        P.start("path"),
        P.positional("path", T.string),
        P.pair("page", T.string)
      )
    );
  }
};
var SymbolInstances = class {
  constructor(expr) {
    this.symbol_instances = /* @__PURE__ */ new Map();
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("symbol_instances"),
        P.mapped_collection(
          "symbol_instances",
          "path",
          (obj) => obj.path,
          T.item(SymbolInstance)
        )
      )
    );
  }
  static {
    __name(this, "SymbolInstances");
  }
  get(key2) {
    return this.symbol_instances.get(key2);
  }
};
var SymbolInstance = class {
  static {
    __name(this, "SymbolInstance");
  }
  constructor(expr) {
    Object.assign(
      this,
      parse_expr(
        expr,
        // note: start is "path"
        P.start("path"),
        P.positional("path", T.string),
        P.pair("reference", T.string),
        P.pair("unit", T.number),
        P.pair("value", T.string),
        P.pair("footprint", T.string)
      )
    );
  }
};
var SchematicSheet = class {
  constructor(expr, parent) {
    this.parent = parent;
    this.properties = /* @__PURE__ */ new Map();
    this.pins = [];
    this.instances = /* @__PURE__ */ new Map();
    const parsed = parse_expr(
      expr,
      P.start("sheet"),
      P.item("at", At),
      P.vec2("size"),
      P.item("stroke", Stroke),
      P.item("fill", Fill),
      P.pair("fields_autoplaced", T.boolean),
      P.pair("uuid", T.string),
      P.mapped_collection(
        "properties",
        "property",
        (prop) => prop.name,
        T.item(Property2, this)
      ),
      P.collection("pins", "pin", T.item(SchematicSheetPin, this)),
      // (instances
      //   (project "kit-dev-coldfire-xilinx_5213"
      //     (path "/f5d7a48d-4587-4550-a504-c505ca11d375" (page "3"))))
      P.object(
        "instances",
        {},
        P.collection(
          "projects",
          "project",
          T.object(
            null,
            P.start("project"),
            P.positional("name", T.string),
            P.collection(
              "paths",
              "path",
              T.object(
                null,
                P.start("path"),
                P.positional("path"),
                P.pair("page", T.string)
              )
            )
          )
        )
      )
    );
    const parsed_instances = parsed["instances"];
    delete parsed["instances"];
    Object.assign(this, parsed);
    for (const project of parsed_instances?.["projects"] ?? []) {
      for (const path of project?.["paths"] ?? []) {
        const inst = new SchematicSheetInstance();
        inst.path = path["path"];
        inst.page = path["page"];
        this.instances.set(inst.path, inst);
      }
    }
  }
  static {
    __name(this, "SchematicSheet");
  }
  get_property_text(name) {
    return this.properties.get(name)?.text;
  }
  get sheetname() {
    return this.get_property_text("Sheetname") ?? this.get_property_text("Sheet name");
  }
  get sheetfile() {
    return this.get_property_text("Sheetfile") ?? this.get_property_text("Sheet file");
  }
  resolve_text_var(name) {
    return this.parent?.resolve_text_var(name);
  }
};
var SchematicSheetPin = class {
  constructor(expr, parent) {
    this.parent = parent;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("pin"),
        P.positional("name", T.string),
        P.positional("shape", T.string),
        P.item("at", At),
        P.item("effects", Effects),
        P.pair("uuid", T.string)
      )
    );
  }
  static {
    __name(this, "SchematicSheetPin");
  }
};
var SchematicSheetInstance = class {
  static {
    __name(this, "SchematicSheetInstance");
  }
};

// src/hurt/kicanvas/kicad/default_drawing_sheet.kicad_wks
var default_drawing_sheet_default = '(kicad_wks (version 20210606) (generator pl_editor)\n  (setup\n    (textsize 1.5 1.5) (linewidth 0.15) (textlinewidth 0.15)\n    (left_margin 10) (right_margin 10) (top_margin 10) (bottom_margin 10))\n  (rect (name "") (start 110 34) (end 2 2) (comment "rect around the title block"))\n  (rect (name "") (start 0 0 ltcorner) (end 0 0) (repeat 2) (incrx 2) (incry 2))\n  (line (name "") (start 50 2 ltcorner) (end 50 0 ltcorner) (repeat 30) (incrx 50))\n  (tbtext "1" (name "") (pos 25 1 ltcorner) (font (size 1.3 1.3)) (repeat 100) (incrx 50))\n  (line (name "") (start 50 2 lbcorner) (end 50 0 lbcorner) (repeat 30) (incrx 50))\n  (tbtext "1" (name "") (pos 25 1 lbcorner) (font (size 1.3 1.3)) (repeat 100) (incrx 50))\n  (line (name "") (start 0 50 ltcorner) (end 2 50 ltcorner) (repeat 30) (incry 50))\n  (tbtext "A" (name "") (pos 1 25 ltcorner) (font (size 1.3 1.3)) (justify center) (repeat 100) (incry 50))\n  (line (name "") (start 0 50 rtcorner) (end 2 50 rtcorner) (repeat 30) (incry 50))\n  (tbtext "A" (name "") (pos 1 25 rtcorner) (font (size 1.3 1.3)) (justify center) (repeat 100) (incry 50))\n  (tbtext "Date: ${ISSUE_DATE}" (name "") (pos 87 6.9))\n  (line (name "") (start 110 5.5) (end 2 5.5))\n  (tbtext "${KICAD_VERSION}" (name "") (pos 109 4.1) (comment "KiCad version"))\n  (line (name "") (start 110 8.5) (end 2 8.5))\n  (tbtext "Rev: ${REVISION}" (name "") (pos 24 6.9) (font bold))\n  (tbtext "Size: ${PAPER}" (name "") (pos 109 6.9) (comment "Paper format name"))\n  (tbtext "Id: ${#}/${##}" (name "") (pos 24 4.1) (comment "Sheet id"))\n  (line (name "") (start 110 12.5) (end 2 12.5))\n  (tbtext "Title: ${TITLE}" (name "") (pos 109 10.7) (font (size 2 2) bold italic))\n  (tbtext "File: ${FILENAME}" (name "") (pos 109 14.3))\n  (line (name "") (start 110 18.5) (end 2 18.5))\n  (tbtext "Sheet: ${SHEETPATH}" (name "") (pos 109 17))\n  (tbtext "${COMPANY}" (name "") (pos 109 20) (font bold) (comment "Company name"))\n  (tbtext "${COMMENT1}" (name "") (pos 109 23) (comment "Comment 0"))\n  (tbtext "${COMMENT2}" (name "") (pos 109 26) (comment "Comment 1"))\n  (tbtext "${COMMENT3}" (name "") (pos 109 29) (comment "Comment 2"))\n  (tbtext "${COMMENT4}" (name "") (pos 109 32) (comment "Comment 3"))\n  (line (name "") (start 90 8.5) (end 90 5.5))\n  (line (name "") (start 26 8.5) (end 26 2))\n)\n';

// src/hurt/kicanvas/kicad/drawing-sheet.ts
var DrawingSheet = class _DrawingSheet {
  constructor(expr) {
    this.setup = new Setup2();
    this.drawings = [];
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("kicad_wks"),
        P.pair("version", T.number),
        P.pair("generator", T.string),
        P.item("setup", Setup2),
        P.collection("drawings", "line", T.item(Line2, this)),
        P.collection("drawings", "rect", T.item(Rect2, this)),
        P.collection("drawings", "polygon", T.item(Polygon2, this)),
        P.collection("drawings", "bitmap", T.item(Bitmap, this)),
        P.collection("drawings", "tbtext", T.item(TbText, this))
      )
    );
  }
  static {
    __name(this, "DrawingSheet");
  }
  static default() {
    return new _DrawingSheet(default_drawing_sheet_default);
  }
  *items() {
    yield new Rect2(
      `(rect (name "") (start ${-this.setup.left_margin} ${-this.setup.right_margin} ltcorner) (end ${-this.setup.right_margin} ${-this.setup.bottom_margin} rbcorner) (comment "page outline"))`,
      this
    );
    yield* this.drawings;
  }
  get paper() {
    return this.document?.paper;
  }
  get width() {
    return this.paper?.width ?? 297;
  }
  get height() {
    return this.paper?.height ?? 210;
  }
  get size() {
    return new Vec2(this.width, this.height);
  }
  get top_left() {
    return new Vec2(this.setup.left_margin, this.setup.top_margin);
  }
  get top_right() {
    return new Vec2(
      this.width - this.setup.right_margin,
      this.setup?.top_margin
    );
  }
  get bottom_right() {
    return new Vec2(
      this.width - this.setup.right_margin,
      this.height - this.setup.bottom_margin
    );
  }
  get bottom_left() {
    return new Vec2(
      this.setup.left_margin,
      this.height - this.setup.bottom_margin
    );
  }
  get margin_bbox() {
    return BBox.from_points([this.top_left, this.bottom_right]);
  }
  get page_bbox() {
    return BBox.from_corners(0, 0, this.width, this.height);
  }
  resolve_text_var(name) {
    switch (name) {
      case "PAPER":
        return this.paper?.size || "";
      // TODO: Mock values for now, should be provided by the project
      // when that's implemented.
      case "#":
        return "1";
      case "##":
        return "1";
      case "SHEETPATH":
        return "/";
      case "KICAD_VERSION":
        return "KiCanvas Alpha";
    }
    return this.document?.resolve_text_var(name);
  }
};
var Setup2 = class {
  constructor(expr) {
    this.linewidth = 0.15;
    this.textsize = new Vec2(1.5, 1.5);
    this.textlinewidth = 0.15;
    this.top_margin = 10;
    this.left_margin = 10;
    this.bottom_margin = 10;
    this.right_margin = 10;
    if (expr) {
      Object.assign(
        this,
        parse_expr(
          expr,
          P.start("setup"),
          P.pair("linewidth", T.number),
          P.vec2("textsize"),
          P.pair("textlinewidth", T.number),
          P.pair("top_margin", T.number),
          P.pair("left_margin", T.number),
          P.pair("bottom_margin", T.number),
          P.pair("right_margin", T.number)
        )
      );
    }
  }
  static {
    __name(this, "Setup");
  }
};
var Coordinate = class {
  constructor(expr) {
    this.position = new Vec2(0, 0);
    this.anchor = "rbcorner";
    const parsed = parse_expr(
      expr,
      P.positional("start_token"),
      P.positional("x", T.number),
      P.positional("y", T.number),
      P.positional("anchor", T.string)
    );
    this.position.x = parsed["x"];
    this.position.y = parsed["y"];
    this.anchor = parsed["anchor"] ?? this.anchor;
  }
  static {
    __name(this, "Coordinate");
  }
};
var DrawingSheetItem = class {
  constructor(parent) {
    this.repeat = 1;
    this.incry = 0;
    this.incrx = 0;
    this.parent = parent;
  }
  static {
    __name(this, "DrawingSheetItem");
  }
  static {
    this.common_expr_defs = [
      P.pair("name", T.string),
      P.pair("comment", T.string),
      P.pair("option", T.string),
      P.pair("repeat", T.number),
      P.pair("incrx", T.number),
      P.pair("incry", T.number),
      P.pair("linewidth", T.number)
    ];
  }
};
var Line2 = class extends DrawingSheetItem {
  static {
    __name(this, "Line");
  }
  constructor(expr, parent) {
    super(parent);
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("line"),
        P.item("start", Coordinate),
        P.item("end", Coordinate),
        ...DrawingSheetItem.common_expr_defs
      )
    );
  }
};
var Rect2 = class extends DrawingSheetItem {
  static {
    __name(this, "Rect");
  }
  constructor(expr, parent) {
    super(parent);
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("rect"),
        P.item("start", Coordinate),
        P.item("end", Coordinate),
        ...DrawingSheetItem.common_expr_defs
      )
    );
  }
};
var Polygon2 = class extends DrawingSheetItem {
  static {
    __name(this, "Polygon");
  }
  constructor(expr, parent) {
    super(parent);
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("polygon"),
        P.item("pos", Coordinate),
        P.pair("rotate", T.number),
        P.list("pts", T.vec2),
        ...DrawingSheetItem.common_expr_defs
      )
    );
  }
};
var Bitmap = class extends DrawingSheetItem {
  static {
    __name(this, "Bitmap");
  }
  constructor(expr, parent) {
    super(parent);
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("bitmap"),
        P.item("pos", Coordinate),
        P.pair("scale", T.number),
        P.pair("pngdata", T.string),
        ...DrawingSheetItem.common_expr_defs
      )
    );
  }
};
var TbText = class extends DrawingSheetItem {
  constructor(expr, parent) {
    super(parent);
    this.incrlabel = 1;
    this.rotate = 0;
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("tbtext"),
        P.positional("text"),
        P.item("pos", Coordinate),
        P.pair("incrlabel", T.number),
        P.pair("maxlen", T.number),
        P.pair("maxheight", T.number),
        P.item("font", Font2),
        P.pair("rotate", T.number),
        P.pair("justify", T.string),
        ...DrawingSheetItem.common_expr_defs
      )
    );
  }
  static {
    __name(this, "TbText");
  }
  get shown_text() {
    return expand_text_vars(this.text, this.parent);
  }
};
var Font2 = class {
  constructor(expr) {
    this.color = Color.transparent_black;
    this.size = new Vec2(1.27, 1.27);
    Object.assign(
      this,
      parse_expr(
        expr,
        P.start("font"),
        P.pair("face", T.string),
        P.atom("bold"),
        P.atom("italic"),
        P.vec2("size"),
        P.pair("linewidth", T.number)
      )
    );
  }
  static {
    __name(this, "Font");
  }
};

// src/hurt/kicanvas/base/object.ts
function merge(dst, src) {
  if (src == null || src == void 0) {
    return;
  }
  for (const key2 of Object.keys(src)) {
    if (is_object(dst[key2])) {
      merge(dst[key2], src[key2]);
    } else {
      dst[key2] = src[key2];
    }
  }
}
__name(merge, "merge");

// src/hurt/kicanvas/kicad/project-settings.ts
var ProjectSettings = class _ProjectSettings {
  constructor() {
    this.board = new BoardSettings();
    this.boards = [];
    this.libraries = { pinned_footprint_libs: [], pinned_symbol_libs: [] };
    this.meta = { filename: "unknown.kicad_pro", version: 1 };
    this.pcbnew = { page_layout_descr_file: "" };
    this.schematic = new SchematicSettings();
    this.sheets = [];
    this.text_variables = {};
  }
  static {
    __name(this, "ProjectSettings");
  }
  static load(src) {
    const project = new _ProjectSettings();
    merge(project, src);
    return project;
  }
};
var BoardSettings = class {
  constructor() {
    // board_design_settings.cpp
    this.design_settings = new BoardDesignSettings();
  }
  static {
    __name(this, "BoardSettings");
  }
};
var BoardDesignSettings = class {
  constructor() {
    this.defaults = new BoardDesignSettingsDefaults();
  }
  static {
    __name(this, "BoardDesignSettings");
  }
};
var BoardDesignSettingsDefaults = class {
  constructor() {
    this.board_outline_line_width = 0.1;
    this.copper_line_width = 0.2;
    this.copper_text_size_h = 1.5;
    this.copper_text_size_v = 1.5;
    this.copper_text_thickness = 0.3;
    this.other_line_width = 0.15;
    this.silk_line_width = 0.15;
    this.silk_text_size_h = 1;
    this.silk_text_size_v = 1;
    this.silk_text_thickness = 0.15;
  }
  static {
    __name(this, "BoardDesignSettingsDefaults");
  }
};
var SchematicSettings = class {
  constructor() {
    this.drawing = new SchematicDrawingSettings();
    this.meta = { version: 1 };
  }
  static {
    __name(this, "SchematicSettings");
  }
};
var SchematicDrawingSettings = class {
  constructor() {
    this.dashed_lines_dash_length_ratio = 12;
    this.dashed_lines_gap_length_ratio = 3;
    this.default_line_thickness = 6;
    this.default_text_size = 50;
    this.intersheets_ref_own_page = false;
    this.intersheets_ref_prefix = "";
    this.intersheets_ref_short = false;
    this.intersheets_ref_show = false;
    this.intersheets_ref_suffix = "";
    this.junction_size_choice = 3;
    this.label_size_ratio = 0.375;
    this.pin_symbol_size = 25;
    this.text_offset_ratio = 0.15;
  }
  static {
    __name(this, "SchematicDrawingSettings");
  }
};

// src/hurt/kicanvas/base/async.ts
var DeferredPromise = class {
  static {
    __name(this, "DeferredPromise");
  }
  #promise;
  #resolve;
  #reject;
  #outcome;
  #value;
  constructor() {
    this.#promise = new Promise((resolve, reject) => {
      this.#resolve = resolve;
      this.#reject = reject;
    });
  }
  get rejected() {
    return this.#outcome === 1 /* Rejected */;
  }
  get resolved() {
    return this.#outcome === 0 /* Resolved */;
  }
  get settled() {
    return !!this.#outcome;
  }
  get value() {
    return this.#value;
  }
  then(onfulfilled, onrejected) {
    return this.#promise.then(onfulfilled, onrejected);
  }
  resolve(value) {
    this.#outcome = 0 /* Resolved */;
    this.#value = value;
    this.#resolve(value);
  }
  reject(error) {
    this.#outcome = 1 /* Rejected */;
    this.#value = error;
    this.#reject(error);
  }
};
var Barrier = class extends DeferredPromise {
  static {
    __name(this, "Barrier");
  }
  get isOpen() {
    return this.resolved && this.value === true;
  }
  open() {
    this.resolve(true);
  }
};

// src/hurt/kicanvas/base/iterator.ts
function first(iterable) {
  return iterable[Symbol.iterator]().next().value;
}
__name(first, "first");
function* map(iterable, callback) {
  let n = 0;
  for (const i of iterable) {
    yield callback(i, n);
    n++;
  }
}
__name(map, "map");
function length(iterable) {
  let n = 0;
  for (const _ of iterable) {
    n++;
  }
  return n;
}
__name(length, "length");

// src/hurt/kicanvas/base/paths.ts
function dirname(path) {
  if (path instanceof URL) {
    path = path.pathname;
  }
  return path.split("/").slice(0, -1).join("/");
}
__name(dirname, "dirname");
function normalize_join(...parts) {
  return parts.flatMap((p) => p.split("/")).filter((s) => s !== "").join("/");
}
__name(normalize_join, "normalize_join");

// src/hurt/kicanvas/kicanvas/project.ts
var log2 = new Logger("kicanvas:project");
var Project = class extends EventTarget {
  constructor() {
    super(...arguments);
    this.#files_by_name = /* @__PURE__ */ new Map();
    this.#pages_by_path = /* @__PURE__ */ new Map();
    this.loaded = new Barrier();
    this.settings = new ProjectSettings();
    this.#active_page = null;
  }
  static {
    __name(this, "Project");
  }
  #fs;
  #files_by_name;
  #pages_by_path;
  #root_schematic_page;
  dispose() {
    this.#files_by_name.clear();
    this.#pages_by_path.clear();
  }
  async load(fs) {
    log2.info(`Loading project from ${fs.constructor.name}`);
    this.settings = new ProjectSettings();
    this.#files_by_name.clear();
    this.#pages_by_path.clear();
    this.#fs = fs;
    const proj_promises = [];
    for (const filename of this.#fs.list()) {
      proj_promises.push(this.#load_file(filename));
    }
    await Promise.all(proj_promises);
    let load_new = true;
    const loaded_files = [];
    while (load_new) {
      load_new = false;
      const pending = [];
      for (const sch of this.schematics()) {
        const base_dir = dirname(sch.filename);
        for (const subsch of sch.sheets) {
          if (!subsch.sheetfile) {
            continue;
          }
          const new_file = normalize_join(base_dir, subsch.sheetfile);
          if (loaded_files.includes(new_file)) {
            continue;
          }
          load_new = true;
          loaded_files.push(new_file);
          if (await this.#fs.has(new_file)) {
            pending.push(this.#load_file(new_file));
          } else {
            log2.warn(`file "${new_file}" is not existed, skip it.`);
          }
        }
      }
      await Promise.all(pending);
    }
    this.#determine_schematic_hierarchy();
    this.loaded.open();
    this.dispatchEvent(
      new CustomEvent("load", {
        detail: this
      })
    );
  }
  async #load_file(filename) {
    log2.info(`Loading file ${filename}`);
    if (filename.endsWith(".kicad_sch")) {
      return await this.#load_doc(KicadSch, filename);
    }
    if (filename.endsWith(".kicad_pcb")) {
      return await this.#load_doc(KicadPCB, filename);
    }
    if (filename.endsWith(".kicad_pro")) {
      return this.#load_meta(filename);
    }
    log2.warn(`Couldn't load ${filename}: unknown file type`);
  }
  async #load_doc(document_class, filename) {
    if (this.#files_by_name.has(filename)) {
      return this.#files_by_name.get(filename);
    }
    const text = await this.#get_file_text(filename);
    const doc = new document_class(filename, text);
    doc.project = this;
    this.#files_by_name.set(filename, doc);
    if (doc instanceof KicadPCB) {
      const page = new ProjectPage(
        this,
        "pcb",
        doc.filename,
        "",
        "Board",
        ""
      );
      this.#pages_by_path.set(page.project_path, page);
    }
    return doc;
  }
  async #load_meta(filename) {
    const text = await this.#get_file_text(filename);
    const data = JSON.parse(text);
    this.settings = ProjectSettings.load(data);
  }
  async #get_file_text(filename) {
    return await (await this.#fs.get(filename)).text();
  }
  #determine_schematic_hierarchy() {
    log2.info("Determining schematic hierarchy");
    const paths_to_schematics = /* @__PURE__ */ new Map();
    const paths_to_sheet_instances = /* @__PURE__ */ new Map();
    for (const schematic of this.schematics()) {
      paths_to_schematics.set(`/${schematic.uuid}`, schematic);
      for (const sheet of schematic.sheets) {
        const sheet_sch = this.#files_by_name.get(
          sheet.sheetfile ?? ""
        );
        if (!sheet_sch) {
          continue;
        }
        for (const instance of sheet.instances.values()) {
          paths_to_schematics.set(instance.path, schematic);
          paths_to_sheet_instances.set(
            `${instance.path}/${sheet.uuid}`,
            {
              sheet,
              instance
            }
          );
        }
      }
    }
    const paths = Array.from(paths_to_sheet_instances.keys()).sort(
      (a, b) => a.length - b.length
    );
    let root;
    for (const path of paths) {
      const parent_path = path.split("/").slice(0, -1).join("/");
      if (!parent_path) {
        continue;
      }
      root = paths_to_schematics.get(parent_path);
      if (root) {
        break;
      }
    }
    let pages = [];
    if (root) {
      this.#root_schematic_page = new ProjectPage(
        this,
        "schematic",
        root.filename,
        `/${root.uuid}`,
        "Root",
        "1"
      );
      pages.push(this.#root_schematic_page);
      for (const [path, sheet] of paths_to_sheet_instances.entries()) {
        pages.push(
          new ProjectPage(
            this,
            "schematic",
            sheet.sheet.sheetfile,
            path,
            sheet.sheet.sheetname ?? sheet.sheet.sheetfile,
            sheet.instance.page ?? ""
          )
        );
      }
    }
    pages = sorted_by_numeric_strings(pages, (p) => p.page);
    for (const page of pages) {
      this.#pages_by_path.set(page.project_path, page);
    }
    const seen_schematic_files = new Set(
      map(this.#pages_by_path.values(), (p) => p.filename)
    );
    for (const schematic of this.schematics()) {
      if (!seen_schematic_files.has(schematic.filename)) {
        const page = new ProjectPage(
          this,
          "schematic",
          schematic.filename,
          `/${schematic.uuid}`,
          schematic.filename
        );
        this.#pages_by_path.set(page.project_path, page);
      }
    }
    this.#root_schematic_page = first(this.#pages_by_path.values());
    if (!this.#root_schematic_page) {
      log2.error("No vaild root schematic was found.");
    }
  }
  *files() {
    yield* this.#files_by_name.values();
  }
  file_by_name(name) {
    return this.#files_by_name.get(name);
  }
  *boards() {
    for (const value of this.#files_by_name.values()) {
      if (value instanceof KicadPCB) {
        yield value;
      }
    }
  }
  get has_boards() {
    return length(this.boards()) > 0;
  }
  *schematics() {
    for (const value of this.#files_by_name.values()) {
      if (value instanceof KicadSch) {
        yield value;
      }
    }
  }
  get has_schematics() {
    return length(this.schematics()) > 0;
  }
  *pages() {
    yield* this.#pages_by_path.values();
  }
  get first_page() {
    return first(this.pages());
  }
  get root_schematic_page() {
    return this.#root_schematic_page;
  }
  page_by_path(project_path) {
    return this.#pages_by_path.get(project_path);
  }
  async download(name) {
    if (this.#pages_by_path.has(name)) {
      name = this.#pages_by_path.get(name).filename;
    }
    return await this.#fs.download(name);
  }
  #active_page;
  get active_page() {
    return this.#active_page;
  }
  set_active_page(page_or_path) {
    let page;
    if (is_string(page_or_path)) {
      page = this.page_by_path(page_or_path);
    } else {
      page = page_or_path;
    }
    if (!page) {
      page = this.first_page;
    }
    if (!page) {
      throw new Error(`Unable to find ${page_or_path}`);
    }
    this.#active_page = page;
    this.dispatchEvent(
      new CustomEvent("change", {
        detail: this
      })
    );
  }
};
var ProjectPage = class {
  constructor(project, type, filename, sheet_path, name, page) {
    this.project = project;
    this.type = type;
    this.filename = filename;
    this.sheet_path = sheet_path;
    this.name = name;
    this.page = page;
  }
  static {
    __name(this, "ProjectPage");
  }
  /**
   * A unique identifier for this page within the project,
   * made from the filename and sheet path.
   */
  get project_path() {
    if (this.sheet_path) {
      return `${this.filename}:${this.sheet_path}`;
    } else {
      return this.filename;
    }
  }
  get document() {
    return this.project.file_by_name(this.filename);
  }
};

// src/hurt/kicanvas/kicanvas/themes/kicad-default.ts
var theme = {
  name: "kicad",
  friendly_name: "KiCad",
  board: {
    anchor: Color.from_css("rgb(255, 38, 226)"),
    aux_items: Color.from_css("rgb(255, 255, 255)"),
    b_adhes: Color.from_css("rgb(0, 0, 132)"),
    b_crtyd: Color.from_css("rgb(38, 233, 255)"),
    b_fab: Color.from_css("rgb(88, 93, 132)"),
    b_mask: Color.from_css("rgba(2, 255, 238, 0.400)"),
    b_paste: Color.from_css("rgba(0, 194, 194, 0.902)"),
    b_silks: Color.from_css("rgb(232, 178, 167)"),
    background: Color.from_css("rgb(0, 16, 35)"),
    cmts_user: Color.from_css("rgb(89, 148, 220)"),
    // conflicts_shadow: Color.from_css("rgba(255, 0, 5, 0.502)"),
    copper: {
      b: Color.from_css("rgb(77, 127, 196)"),
      f: Color.from_css("rgb(200, 52, 52)"),
      in1: Color.from_css("rgb(127, 200, 127)"),
      in10: Color.from_css("rgb(237, 124, 51)"),
      in11: Color.from_css("rgb(91, 195, 235)"),
      in12: Color.from_css("rgb(247, 111, 142)"),
      in13: Color.from_css("rgb(167, 165, 198)"),
      in14: Color.from_css("rgb(40, 204, 217)"),
      in15: Color.from_css("rgb(232, 178, 167)"),
      in16: Color.from_css("rgb(242, 237, 161)"),
      in17: Color.from_css("rgb(237, 124, 51)"),
      in18: Color.from_css("rgb(91, 195, 235)"),
      in19: Color.from_css("rgb(247, 111, 142)"),
      in2: Color.from_css("rgb(206, 125, 44)"),
      in20: Color.from_css("rgb(167, 165, 198)"),
      in21: Color.from_css("rgb(40, 204, 217)"),
      in22: Color.from_css("rgb(232, 178, 167)"),
      in23: Color.from_css("rgb(242, 237, 161)"),
      in24: Color.from_css("rgb(237, 124, 51)"),
      in25: Color.from_css("rgb(91, 195, 235)"),
      in26: Color.from_css("rgb(247, 111, 142)"),
      in27: Color.from_css("rgb(167, 165, 198)"),
      in28: Color.from_css("rgb(40, 204, 217)"),
      in29: Color.from_css("rgb(232, 178, 167)"),
      in3: Color.from_css("rgb(79, 203, 203)"),
      in30: Color.from_css("rgb(242, 237, 161)"),
      in4: Color.from_css("rgb(219, 98, 139)"),
      in5: Color.from_css("rgb(167, 165, 198)"),
      in6: Color.from_css("rgb(40, 204, 217)"),
      in7: Color.from_css("rgb(232, 178, 167)"),
      in8: Color.from_css("rgb(242, 237, 161)"),
      in9: Color.from_css("rgb(141, 203, 129)")
    },
    cursor: Color.from_css("rgb(255, 255, 255)"),
    drc_error: Color.from_css("rgba(215, 91, 107, 0.800)"),
    drc_exclusion: Color.from_css("rgba(255, 255, 255, 0.800)"),
    drc_warning: Color.from_css("rgba(255, 208, 66, 0.800)"),
    dwgs_user: Color.from_css("rgb(194, 194, 194)"),
    eco1_user: Color.from_css("rgb(180, 219, 210)"),
    eco2_user: Color.from_css("rgb(216, 200, 82)"),
    edge_cuts: Color.from_css("rgb(208, 210, 205)"),
    f_adhes: Color.from_css("rgb(132, 0, 132)"),
    f_crtyd: Color.from_css("rgb(255, 38, 226)"),
    f_fab: Color.from_css("rgb(175, 175, 175)"),
    f_mask: Color.from_css("rgba(216, 100, 255, 0.400)"),
    f_paste: Color.from_css("rgba(180, 160, 154, 0.902)"),
    f_silks: Color.from_css("rgb(242, 237, 161)"),
    footprint_text_invisible: Color.from_css("rgb(132, 132, 132)"),
    grid: Color.from_css("rgb(132, 132, 132)"),
    grid_axes: Color.from_css("rgb(194, 194, 194)"),
    // locked_shadow: Color.from_css("rgba(255, 38, 226, 0.502)"),
    margin: Color.from_css("rgb(255, 38, 226)"),
    no_connect: Color.from_css("rgb(0, 0, 132)"),
    pad_plated_hole: Color.from_css("rgb(194, 194, 0)"),
    pad_through_hole: Color.from_css("rgb(227, 183, 46)"),
    // page_limits: Color.from_css("rgb(132, 132, 132)"),
    non_plated_hole: Color.from_css("rgb(26, 196, 210)"),
    // plated_hole: Color.from_css("rgb(26, 196, 210)"),
    ratsnest: Color.from_css("rgba(245, 255, 213, 0.702)"),
    user_1: Color.from_css("rgb(194, 194, 194)"),
    user_2: Color.from_css("rgb(89, 148, 220)"),
    user_3: Color.from_css("rgb(180, 219, 210)"),
    user_4: Color.from_css("rgb(216, 200, 82)"),
    user_5: Color.from_css("rgb(194, 194, 194)"),
    user_6: Color.from_css("rgb(89, 148, 220)"),
    user_7: Color.from_css("rgb(180, 219, 210)"),
    user_8: Color.from_css("rgb(216, 200, 82)"),
    user_9: Color.from_css("rgb(232, 178, 167)"),
    via_blind_buried: Color.from_css("rgb(187, 151, 38)"),
    via_hole: Color.from_css("rgb(227, 183, 46)"),
    via_micro: Color.from_css("rgb(0, 132, 132)"),
    via_through: Color.from_css("rgb(236, 236, 236)"),
    worksheet: Color.from_css("rgb(200, 114, 171)")
  },
  schematic: {
    anchor: Color.from_css("rgb(0, 0, 255)"),
    aux_items: Color.from_css("rgb(0, 0, 0)"),
    background: Color.from_css("rgb(245, 244, 239)"),
    brightened: Color.from_css("rgb(255, 0, 255)"),
    bus: Color.from_css("rgb(0, 0, 132)"),
    bus_junction: Color.from_css("rgb(0, 0, 132)"),
    component_body: Color.from_css("rgb(255, 255, 194)"),
    component_outline: Color.from_css("rgb(132, 0, 0)"),
    cursor: Color.from_css("rgb(15, 15, 15)"),
    erc_error: Color.from_css("rgba(230, 9, 13, 0.800)"),
    // erc_exclusion: Color.from_css("rgba(94, 194, 194, 0.800)"),
    erc_warning: Color.from_css("rgba(209, 146, 0, 0.800)"),
    fields: Color.from_css("rgb(132, 0, 132)"),
    grid: Color.from_css("rgb(181, 181, 181)"),
    grid_axes: Color.from_css("rgb(0, 0, 132)"),
    hidden: Color.from_css("rgb(94, 194, 194)"),
    // hovered: Color.from_css("rgb(0, 0, 255)"),
    junction: Color.from_css("rgb(0, 150, 0)"),
    label_global: Color.from_css("rgb(132, 0, 0)"),
    label_hier: Color.from_css("rgb(114, 86, 0)"),
    label_local: Color.from_css("rgb(15, 15, 15)"),
    netclass_flag: Color.from_css("rgb(72, 72, 72)"),
    no_connect: Color.from_css("rgb(0, 0, 132)"),
    note: Color.from_css("rgb(0, 0, 194)"),
    // note_background: Color.from_css("rgba(0, 0, 0, 0.000)"),
    // page_limits: Color.from_css("rgb(181, 181, 181)"),
    pin: Color.from_css("rgb(132, 0, 0)"),
    pin_name: Color.from_css("rgb(0, 100, 100)"),
    pin_number: Color.from_css("rgb(169, 0, 0)"),
    // private_note: Color.from_css("rgb(72, 72, 255)"),
    reference: Color.from_css("rgb(0, 100, 100)"),
    rule_area: Color.from_css("rgb(255, 0, 0)"),
    shadow: Color.from_css("rgba(199, 235, 255, 0.800)"),
    sheet: Color.from_css("rgb(132, 0, 0)"),
    sheet_background: Color.from_css("rgba(255, 255, 255, 0.000)"),
    sheet_fields: Color.from_css("rgb(132, 0, 132)"),
    sheet_filename: Color.from_css("rgb(114, 86, 0)"),
    sheet_label: Color.from_css("rgb(0, 100, 100)"),
    sheet_name: Color.from_css("rgb(0, 100, 100)"),
    value: Color.from_css("rgb(0, 100, 100)"),
    wire: Color.from_css("rgb(0, 150, 0)"),
    worksheet: Color.from_css("rgb(132, 0, 0)")
  }
};
var kicad_default_default = theme;

// src/hurt/kicanvas/kicad/text/glyph.ts
var Glyph = class {
  static {
    __name(this, "Glyph");
  }
};
var StrokeGlyph = class _StrokeGlyph extends Glyph {
  constructor(strokes, bbox) {
    super();
    this.strokes = strokes;
    this.bbox = bbox;
  }
  static {
    __name(this, "StrokeGlyph");
  }
  transform(glyph_size, offset, tilt, angle, mirror2, origin) {
    const bb = this.bbox.copy();
    bb.x = offset.x + bb.x * glyph_size.x;
    bb.y = offset.y + bb.y * glyph_size.y;
    bb.w = bb.w * glyph_size.x;
    bb.h = bb.h * glyph_size.y;
    if (tilt) {
      bb.w += bb.h * tilt;
    }
    const strokes = [];
    for (const src_stroke of this.strokes) {
      const points = [];
      for (const src_point of src_stroke) {
        let point = src_point.multiply(glyph_size);
        if (tilt > 0) {
          point.x -= point.y * tilt;
        }
        point = point.add(offset);
        if (mirror2) {
          point.x = origin.x - (point.x - origin.x);
        }
        if (angle.degrees != 0) {
          point = angle.rotate_point(point, origin);
        }
        points.push(point);
      }
      strokes.push(points);
    }
    return new _StrokeGlyph(strokes, bb);
  }
};

// src/hurt/kicanvas/kicad/text/markup.ts
var Markup = class {
  constructor(text) {
    this.text = text;
    this.root = parse(tokenize2(text));
    this.root.is_root = true;
  }
  static {
    __name(this, "Markup");
  }
};
var MarkupNode = class {
  constructor() {
    this.is_root = false;
    this.subscript = false;
    this.superscript = false;
    this.overbar = false;
    this.text = "";
    this.children = [];
  }
  static {
    __name(this, "MarkupNode");
  }
};
function* tokenize2(str) {
  const EOF2 = "";
  let start_idx = 0;
  let control_char = null;
  let bracket_count = 0;
  for (let i = 0; i < str.length + 1; i++) {
    const c = i < str.length ? str[i] : EOF2;
    switch (c) {
      case "_":
      case "^":
      case "~":
        control_char = c;
        break;
      case "{":
        if (control_char) {
          bracket_count++;
          yield { text: str.slice(start_idx, i - 1) };
          yield { open: bracket_count, control: control_char };
          control_char = null;
          start_idx = i + 1;
        }
        break;
      case "}":
        if (bracket_count) {
          yield { text: str.slice(start_idx, i) };
          yield { close: bracket_count };
          start_idx = i + 1;
          bracket_count--;
        }
        break;
      case EOF2:
        yield { text: str.slice(start_idx, i) };
        break;
      default:
        control_char = null;
        break;
    }
  }
}
__name(tokenize2, "tokenize");
function parse(tokens) {
  let token;
  const node = new MarkupNode();
  while (token = tokens.next().value) {
    if (token.text) {
      const c = new MarkupNode();
      c.text = token.text;
      node.children.push(c);
      continue;
    }
    if (token.open) {
      const c = parse(tokens);
      switch (token.control) {
        case "^":
          c.superscript = true;
          break;
        case "_":
          c.subscript = true;
          break;
        case "~":
          c.overbar = true;
          break;
      }
      node.children.push(c);
      continue;
    }
    if (token.close) {
      return node;
    }
  }
  return node;
}
__name(parse, "parse");

// src/hurt/kicanvas/kicad/text/font.ts
var Font3 = class {
  constructor(name) {
    this.name = name;
  }
  static {
    __name(this, "Font");
  }
  static {
    /** Used to apply italic slant to stroke fonts and to estimate size of italic outline fonts. */
    this.italic_tilt = 1 / 8;
  }
  static {
    /** Used to determine the spacing between two lines */
    this.interline_pitch_ratio = 1.62;
  }
  draw(gfx, text, position, attributes) {
    if (!gfx || !text) {
      return;
    }
    const lines = this.get_line_positions(text, position, attributes);
    gfx.state.stroke_width = attributes.stroke_width;
    for (const line of lines) {
      this.draw_line(gfx, line.text, line.position, position, attributes);
    }
  }
  /**
   * Computes the width and height of a single line of marked up text.
   *
   * Corresponds to KiCad's FONT::StringBoundaryLimits
   *
   * Used by EDAText.get_text_box(), which, inexplicably, doesn't use
   * get_line_bbox() for what I can only assume is historical reasons.
   *
   * @param text - the text, should be a single line of markup.
   * @param size - width and height of a glyph
   * @param thickness - text thickness, used only to inflate the bounding box.
   * @param bold - note: currently ignored by stroke font, as boldness is
   *               applied by increasing the thickness.
   */
  get_line_extents(text, size, thickness, bold, italic) {
    const style = new TextStyle();
    style.bold = bold;
    style.italic = italic;
    const { bbox } = this.get_markup_as_glyphs(
      text,
      new Vec2(0, 0),
      size,
      new Angle(0),
      false,
      new Vec2(0, 0),
      style
    );
    return new Vec2(bbox.w, bbox.h);
  }
  /**
   * Adds additional line breaks to the given marked up text in order to limit
   * the overall width to the given column_width.
   *
   * Note: this behaves like KiCad's FONT::LinebreakText in that it only
   * breaks on spaces, it does not break within superscript, subscript, or
   * overbar, and it doesn't bother with justification.
   *
   * Used by SCH_TEXTBOX & PCB_TEXTBOX.
   *
   * @param bold - note: ignored by stroke font, as boldness is applied by
   *               increasing the thickness.
   */
  break_lines(text, column_width, glyph_size, thickness, bold, italic) {
    const style = new TextStyle();
    style.bold = bold;
    style.italic = italic;
    const space_width = this.get_text_as_glyphs(
      " ",
      glyph_size,
      new Vec2(0, 0),
      new Angle(0),
      false,
      new Vec2(0, 0),
      style
    ).cursor.x;
    const in_lines = text.split("\n");
    let out_text = "";
    for (let line_n = 0; line_n < in_lines.length; line_n++) {
      const in_line = in_lines[line_n];
      let unset_line = true;
      let line_width = 0;
      const words = this.wordbreak_markup(in_line, glyph_size, style);
      for (const { word, width } of words) {
        if (unset_line) {
          out_text += word;
          line_width += width;
          unset_line = false;
        } else if (line_width + space_width + width < column_width - thickness) {
          out_text += " " + word;
          line_width += space_width + width;
        } else {
          out_text += "\n";
          line_width = 0;
          unset_line = true;
        }
      }
      if (line_n != in_lines.length - 1) {
        out_text += "\n";
      }
    }
    return out_text;
  }
  // protected interfaces below.
  /**
   * Draws a single line of text.
   *
   * Multitext text must be split before calling this function.
   *
   * Corresponds to KiCad's Font::DrawSingleLineText
   *
   * Used by draw()
   */
  draw_line(gfx, text, position, origin, attributes) {
    if (!gfx) {
      return new BBox(0, 0, 0, 0);
    }
    const style = new TextStyle();
    style.italic = attributes.italic;
    style.underline = attributes.underlined;
    const { glyphs, bbox } = this.get_markup_as_glyphs(
      text,
      position,
      attributes.size,
      attributes.angle,
      attributes.mirrored,
      origin,
      style
    );
    const transform = Matrix3.scaling(1e-4, 1e-4);
    for (const glyph of glyphs) {
      for (const stroke of glyph.strokes) {
        const stroke_pts = Array.from(transform.transform_all(stroke));
        gfx.line(
          new Polyline(
            stroke_pts,
            attributes.stroke_width / 1e4,
            attributes.color
          )
        );
      }
    }
    return bbox;
  }
  /**
   * Computes the bounding box for a single line of text.
   *
   * Corresponds to KiCad's FONT::boundingBoxSingleLine
   *
   * Used by get_line_positions() and draw()
   */
  get_line_bbox(text, position, size, italic) {
    const style = new TextStyle();
    style.italic = italic;
    const { bbox, next_position } = this.get_markup_as_glyphs(
      text,
      position,
      size,
      new Angle(0),
      false,
      new Vec2(0, 0),
      style
    );
    return { bbox, cursor: next_position };
  }
  /**
   * Get positions for each line in a multiline text.
   *
   * Used by draw()
   */
  get_line_positions(text, position, attributes) {
    const extents = [];
    const positions = [];
    const lines = text.split("\n");
    const num_lines = lines.length;
    const interline = this.get_interline(
      attributes.size.y,
      attributes.line_spacing
    );
    let height = 0;
    for (let n = 0; n < num_lines; n++) {
      const line = lines[n];
      const line_position = new Vec2(
        position.x,
        position.y + n * interline
      );
      const { cursor: line_end } = this.get_line_bbox(
        line,
        line_position,
        attributes.size,
        attributes.italic
      );
      const line_extents = line_end.sub(line_position);
      extents.push(line_extents);
      if (n == 0) {
        height += attributes.size.y * 1.17;
      } else {
        height += interline;
      }
    }
    const offset = new Vec2(0, attributes.size.y);
    switch (attributes.v_align) {
      case "top":
        break;
      case "center":
        offset.y -= height / 2;
        break;
      case "bottom":
        offset.y -= height;
        break;
    }
    for (let n = 0; n < num_lines; n++) {
      const line_extents = extents[n];
      const line_offset = offset.copy();
      line_offset.y += n * interline;
      switch (attributes.h_align) {
        case "left":
          break;
        case "center":
          line_offset.x = -line_extents.x / 2;
          break;
        case "right":
          line_offset.x = -line_extents.x;
          break;
      }
      positions.push(position.add(line_offset));
    }
    const out = [];
    for (let n = 0; n < num_lines; n++) {
      out.push({
        text: lines[n],
        position: positions[n],
        extents: extents[n]
      });
    }
    return out;
  }
  /**
   * Converts marked up text to glyphs
   *
   * Corresponds to KiCad's FONT::drawMarkup, which doesn't actually draw,
   * just converts to glyphs.
   *
   * Used by string_boundary_limits(), draw_single_line_text(), and
   * bbox_single_line()
   */
  get_markup_as_glyphs(text, position, size, angle, mirror2, origin, style) {
    const markup = new Markup(text);
    return this.get_markup_node_as_glyphs(
      markup.root,
      position,
      size,
      angle,
      mirror2,
      origin,
      style
    );
  }
  /** Internal method used by get_markup_as_glyphs */
  get_markup_node_as_glyphs(node, position, size, angle, mirror2, origin, style) {
    let glyphs = [];
    const bboxes = [];
    const next_position = position.copy();
    let node_style = style.copy();
    if (!node.is_root) {
      if (node.subscript) {
        node_style = new TextStyle();
        node_style.subscript = true;
      }
      if (node.superscript) {
        node_style = new TextStyle();
        node_style.superscript = true;
      }
      node_style.overbar ||= node.overbar;
      if (node.text) {
        const {
          glyphs: node_glyphs,
          cursor,
          bbox
        } = this.get_text_as_glyphs(
          node.text,
          size,
          position,
          angle,
          mirror2,
          origin,
          node_style
        );
        glyphs = node_glyphs;
        bboxes.push(bbox);
        next_position.set(cursor);
      }
    }
    for (const child2 of node.children) {
      const {
        next_position: child_next_position,
        bbox: child_bbox,
        glyphs: child_glyphs
      } = this.get_markup_node_as_glyphs(
        child2,
        next_position,
        size,
        angle,
        mirror2,
        origin,
        node_style
      );
      next_position.set(child_next_position);
      bboxes.push(child_bbox);
      glyphs = glyphs.concat(child_glyphs);
    }
    return {
      next_position,
      bbox: BBox.combine(bboxes),
      glyphs
    };
  }
  /** Breaks text up into words, accounting for markup.
   *
   * Corresponds to KiCad's FONT::wordbreakMarkup
   *
   * As per KiCad, a word can represent an actual word or a run of text
   * with subscript, superscript, or overbar applied.
   *
   * Used by SCH_TEXTBOX & PCB_TEXTBOX
   */
  wordbreak_markup(text, size, style) {
    const markup = new Markup(text);
    return this.wordbreak_markup_node(markup.root, size, style);
  }
  /** Internal method used by wordbreak_markup */
  wordbreak_markup_node(node, size, style) {
    const node_style = style.copy();
    let output = [];
    if (!node.is_root) {
      let escape_char = "";
      if (node.subscript) {
        escape_char = "_";
        node_style.subscript = true;
      }
      if (node.superscript) {
        escape_char = "^";
        node_style.superscript = true;
      }
      if (node.overbar) {
        escape_char = "~";
        node_style.overbar = true;
      }
      if (escape_char) {
        let word = `${escape_char}{`;
        let width = 0;
        if (node.text) {
          const { cursor } = this.get_text_as_glyphs(
            node.text,
            size,
            new Vec2(0, 0),
            new Angle(0),
            false,
            new Vec2(0, 0),
            node_style
          );
          word += node.text;
          width += cursor.x;
        }
        for (const child2 of node.children) {
          const child_words = this.wordbreak_markup_node(
            child2,
            size,
            node_style
          );
          for (const {
            word: child_word,
            width: child_width
          } of child_words) {
            word += child_word;
            width += child_width;
          }
        }
        word += "}";
        return [{ word, width }];
      } else {
        const words = node.text.trim().split(" ");
        if (node.text.endsWith(" ")) {
          words.push(" ");
        }
        for (const word of words) {
          const { cursor } = this.get_text_as_glyphs(
            word,
            size,
            new Vec2(0, 0),
            new Angle(0),
            false,
            new Vec2(0, 0),
            node_style
          );
          output.push({ word, width: cursor.x });
        }
      }
    }
    for (const child2 of node.children) {
      output = output.concat(
        this.wordbreak_markup_node(child2, size, style)
      );
    }
    return output;
  }
};
var TextStyle = class _TextStyle {
  constructor(bold = false, italic = false, subscript = false, superscript = false, overbar = false, underline = false) {
    this.bold = bold;
    this.italic = italic;
    this.subscript = subscript;
    this.superscript = superscript;
    this.overbar = overbar;
    this.underline = underline;
  }
  static {
    __name(this, "TextStyle");
  }
  copy() {
    return new _TextStyle(
      this.bold,
      this.italic,
      this.subscript,
      this.superscript,
      this.overbar,
      this.underline
    );
  }
};
var TextAttributes = class _TextAttributes {
  constructor() {
    this.font = null;
    this.h_align = "center";
    this.v_align = "center";
    this.angle = new Angle(0);
    this.line_spacing = 1;
    this.stroke_width = 0;
    this.italic = false;
    this.bold = false;
    this.underlined = false;
    this.color = Color.transparent_black;
    this.visible = true;
    this.mirrored = false;
    this.multiline = true;
    this.size = new Vec2(0, 0);
    /** Used to keep the text from being rotated upside-down
     * or backwards and becoming difficult to read. */
    this.keep_upright = false;
  }
  static {
    __name(this, "TextAttributes");
  }
  copy() {
    const a = new _TextAttributes();
    a.font = this.font;
    a.h_align = this.h_align;
    a.v_align = this.v_align;
    a.angle = this.angle.copy();
    a.line_spacing = this.line_spacing;
    a.stroke_width = this.stroke_width;
    a.italic = this.italic;
    a.bold = this.bold;
    a.underlined = this.underlined;
    a.color = this.color.copy();
    a.visible = this.visible;
    a.mirrored = this.mirrored;
    a.multiline = this.multiline;
    a.size = this.size.copy();
    return a;
  }
};

// src/hurt/kicanvas/kicad/text/newstroke-glyphs.ts
var shared_glyphs = ["E_JSZS", "G][EI`", "H\\KFXFQNTNVOWPXRXWWYVZT[N[LZKY", "I[MUWU RK[RFY[", "G\\SPVQWRXTXWWYVZT[L[LFSFUGVHWJWLVNUOSPLP", "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH", "H[MPTP RW[M[MFWF", "G]L[LF RLPXP RX[XF", "MWR[RF", "G\\L[LF RX[OO RXFLR", "F^K[KFRUYFY[", "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF", "G\\L[LFTFVGWHXJXMWOVPTQLQ", "JZLFXF RR[RF", "H\\KFY[ RYFK[", "I[RQR[ RKFRQYF", "NVPESH", "HZVZT[P[NZMYLWLQMONNPMTMVN", "MWRMR_QaObNb RRFQGRHSGRFRH", "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[", "JZMMR[WM", "G]JMN[RQV[ZM", "H\\RbRD", "F^K[KFYFY[K[", "RR", "NVTEQH", "JZRRQSRTSSRRRT", "MWR[RF RN?O@NAM@N?NA RV?W@VAU@V?VA", "G\\L[LFQFTGVIWKXOXRWVVXTZQ[L[ RIPQP", "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RTEQH", "I[MUWU RK[RFY[ RN>O@QASAU@V>", "IZNMN[ RPSV[ RVMNU", "G]KPYP RPFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF", "I[NNPMTMVNWPWXVZT[P[NZMXMVWT", "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[", "IZPTNUMWMXNZP[T[VZ RRTPTNSMQMPNNPMTMVN", "MXRMRXSZU[", "H[LTWT RP[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[", "G]RFRb RPMTMVNXPYRYVXXVZT[P[NZLXKVKRLPNNPM", "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RTEQH", "IZPTNUMWMXNZP[T[VZ RRTPTNSMQMPNNPMTMVN RTEQH", "I\\NMN[ RNOONQMTMVNWPWb RTEQH", "MXRMRXSZU[ RTEQH", "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM", "H[MMMXNZP[S[UZVYWWWPVNUM RTEQH", "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RTEQH", "LXOTUT", "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RPQRPTQUSTURVPUOSPQ", "Pf"];
var glyph_data = [
  "JZ",
  "MWRYSZR[QZRYR[ RRSQGRFSGRSRF",
  "JZNFNJ RVFVJ",
  "H]LM[M RRDL_ RYVJV RS_YD",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG RRCR^",
  "F^J[ZF RMFOGPIOKMLKKJIKGMF RYZZXYVWUUVTXUZW[YZ",
  "E_[[Z[XZUWPQNNMKMINGPFQFSGTITJSLRMLQKRJTJWKYLZN[Q[SZTYWUXRXP",
  "MWSFQJ",
  "KYVcUbS_R]QZPUPQQLRISGUDVC",
  "KYNcObQ_R]SZTUTQSLRIQGODNC",
  "JZRFRK RMIRKWI ROORKUO",
  "E_JSZS RR[RK",
  "MWSZS[R]Q^",
  0,
  "MWRYSZR[QZRYR[",
  1,
  "H\\QFSFUGVHWJXNXSWWVYUZS[Q[OZNYMWLSLNMJNHOGQF",
  "H\\X[L[ RR[RFPINKLL",
  "H\\LHMGOFTFVGWHXJXLWOK[X[",
  2,
  "H\\VMV[ RQELTYT",
  "H\\WFMFLPMOONTNVOWPXRXWWYVZT[O[MZLY",
  "H\\VFRFPGOHMKLOLWMYNZP[T[VZWYXWXRWPVOTNPNNOMPLR",
  "H\\KFYFP[",
  "H\\PONNMMLKLJMHNGPFTFVGWHXJXKWMVNTOPONPMQLSLWMYNZP[T[VZWYXWXSWQVPTO",
  "H\\N[R[TZUYWVXRXJWHVGTFPFNGMHLJLOMQNRPSTSVRWQXO",
  "MWRYSZR[QZRYR[ RRNSORPQORNRP",
  "MWSZS[R]Q^ RRNSORPQORNRP",
  "E_ZMJSZY",
  "E_JPZP RZVJV",
  "E_JMZSJY",
  "I[QYRZQ[PZQYQ[ RMGOFTFVGWIWKVMUNSORPQRQS",
  "D_VQUPSOQOOPNQMSMUNWOXQYSYUXVW RVOVWWXXXZW[U[PYMVKRJNKKMIPHTIXK[N]R^V]Y[",
  3,
  4,
  5,
  "G\\L[LFQFTGVIWKXOXRWVVXTZQ[L[",
  6,
  "HZTPMP RM[MFWF",
  "F[VGTFQFNGLIKKJOJRKVLXNZQ[S[VZWYWRSR",
  7,
  8,
  "JZUFUUTXRZO[M[",
  9,
  "HYW[M[MF",
  10,
  "G]L[LFX[XF",
  11,
  12,
  "G]Z]X\\VZSWQVOV RP[NZLXKTKMLINGPFTFVGXIYMYTXXVZT[P[",
  "G\\X[QQ RL[LFTFVGWHXJXMWOVPTQLQ",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG",
  13,
  "G]LFLWMYNZP[T[VZWYXWXF",
  "I[KFR[YF",
  "F^IFN[RLV[[F",
  14,
  15,
  "H\\KFYFK[Y[",
  "KYVbQbQDVD",
  "KYID[_",
  "KYNbSbSDND",
  "LXNHREVH",
  "JZJ]Z]",
  16,
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR",
  "H[M[MF RMNOMSMUNVOWQWWVYUZS[O[MZ",
  17,
  "I\\W[WF RWZU[Q[OZNYMWMQNOONQMUMWN",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT",
  "MYOMWM RR[RISGUFWF",
  "I\\WMW^V`UaSbPbNa RWZU[Q[OZNYMWMQNOONQMUMWN",
  "H[M[MF RV[VPUNSMPMNNMO",
  "MWR[RM RRFQGRHSGRFRH",
  18,
  "IZN[NF RPSV[ RVMNU",
  "MXU[SZRXRF",
  "D`I[IM RIOJNLMOMQNRPR[ RRPSNUMXMZN[P[[",
  "I\\NMN[ RNOONQMTMVNWPW[",
  19,
  "H[MMMb RMNOMSMUNVOWQWWVYUZS[O[MZ",
  "I\\WMWb RWZU[Q[OZNYMWMQNOONQMUMWN",
  "KXP[PM RPQQORNTMVM",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN",
  "MYOMWM RRFRXSZU[W[",
  "H[VMV[ RMMMXNZP[S[UZVY",
  20,
  21,
  "IZL[WM RLMW[",
  "JZMMR[ RWMR[P`OaMb",
  "IZLMWML[W[",
  "KYVcUcSbR`RVQTOSQRRPRFSDUCVC",
  22,
  "KYNcOcQbR`RVSTUSSRRPRFQDOCNC",
  "KZMSNRPQTSVRWQ",
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  "JZ",
  "MWROQNRMSNRORM RRUSaRbQaRURb",
  "HZVZT[P[NZMYLWLQMONNPMTMVN RRJR^",
  "H[LMTM RL[W[ RO[OIPGRFUFWG",
  "H]LYOV RLLOO RVVYY RVOYL RVVTWQWOVNTNQOOQNTNVOWQWTVV",
  "F^JTZT RJMZM RRQR[ RKFRQYF",
  "MWRbRW RRFRQ",
  "I[N]P^S^U]V[UYOSNQNPONQM RVGTFQFOGNIOKUQVSVTUVSW",
  "LXNFOGNHMGNFNH RVFWGVHUGVFVH",
  "@dVKTJPJNKLMKOKSLUNWPXTXVW RRCMDHGELDQEVH[M^R_W^\\[_V`Q_L\\GWDRC",
  "KZOEQDSDUEVGVN RVMTNQNOMNKOIQHVH",
  "H\\RMLSRY RXWTSXO",
  "E_JQZQZV",
  24,
  "@dWXRR RNXNJTJVKWMWOVQTRNR RRCMDHGELDQEVH[M^R_W^\\[_V`Q_L\\GWDRC",
  "LXMGWG",
  "JZRFPGOIPKRLTKUITGRF",
  "E_JOZO RRWRG RZ[J[",
  "JZNAP@S@UAVCVEUGNNVN",
  "JZN@V@RESEUFVHVKUMSNPNNM",
  25,
  "H^MMMb RWXXZZ[ RMXNZP[T[VZWXWM",
  "F]VMV[ ROMOXNZL[ RZMMMKNJP",
  26,
  "MWR\\T]U_TaRbOb",
  "JZVNNN RNCPBR@RN",
  "KYQNOMNKNGOEQDSDUEVGVKUMSNQN",
  "H\\RMXSRY RLWPSLO",
  "G]KQYQ RVNNN RNCPBR@RN RUYUa RQSN]W]",
  "G]KQYQ RVNNN RNCPBR@RN RNTPSSSUTVVVXUZNaVa",
  "G]KQYQ RN@V@RESEUFVHVKUMSNPNNM RUYUa RQSN]W]",
  "I[SORNSMTNSOSM RWaUbPbNaM_M]N[OZQYRXSVSU",
  "I[MUWU RK[RFY[ RP>SA",
  "I[MUWU RK[RFY[ RT>QA",
  "I[MUWU RK[RFY[ RNAR>VA",
  "I[MUWU RK[RFY[ RMAN@P?TAV@W?",
  "I[MUWU RK[RFY[ RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "I[MUWU RK[RFY[ RRFPEOCPAR@TAUCTERF",
  "F`JURU RRPYP RH[OF\\F RRFR[\\[",
  "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH RR\\T]U_TaRbOb",
  "H[MPTP RW[M[MFWF RP>SA",
  "H[MPTP RW[M[MFWF RT>QA",
  "H[MPTP RW[M[MFWF RNAR>VA",
  "H[MPTP RW[M[MFWF RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "MWR[RF RP>SA",
  "MWR[RF RT>QA",
  "MWR[RF RNAR>VA",
  27,
  28,
  "G]L[LFX[XF RMAN@P?TAV@W?",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RP>SA",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RT>QA",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RNAR>VA",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RMAN@P?TAV@W?",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "E_LMXY RXMLY",
  "G]ZFJ[ RP[NZLXKTKMLINGPFTFVGXIYMYTXXVZT[P[",
  "G]LFLWMYNZP[T[VZWYXWXF RP>SA",
  "G]LFLWMYNZP[T[VZWYXWXF RT>QA",
  "G]LFLWMYNZP[T[VZWYXWXF RNAR>VA",
  "G]LFLWMYNZP[T[VZWYXWXF RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "I[RQR[ RKFRQYF RT>QA",
  "G\\LFL[ RLKTKVLWMXOXRWTVUTVLV",
  "F]K[KJLHMGOFRFTGUHVJVMSMQNPPPQQSSTVTXUYWYXXZV[R[PZ",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RPESH",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RTEQH",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNHREVH",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RMHNGPFTHVGWF",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RRHPGOEPCRBTCUETGRH",
  "D`INKMOMQNRP R[ZY[U[SZRXRPSNUMYM[N\\P\\RRSKSITHVHXIZK[O[QZRX",
  "HZVZT[P[NZMYLWLQMONNPMTMVN RR\\T]U_TaRbOb",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RPESH",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RTEQH",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RNHREVH",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "MWR[RM RPESH",
  "MWR[RM RTEQH",
  "LXNHREVH RR[RM",
  "LXNFOGNHMGNFNH RVFWGVHUGVFVH RR[RM",
  "I\\SCQI RWNUMQMONNOMQMXNZP[T[VZWXWLVITGRFNE",
  "I\\NMN[ RNOONQMTMVNWPW[ RMHNGPFTHVGWF",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RPESH",
  29,
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RNHREVH",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RMHNGPFTHVGWF",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "E_ZSJS RRXSYRZQYRXRZ RRLSMRNQMRLRN",
  "H[XMK[ RP[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[",
  "H[VMV[ RMMMXNZP[S[UZVY RPESH",
  "H[VMV[ RMMMXNZP[S[UZVY RTEQH",
  "H[VMV[ RMMMXNZP[S[UZVY RNHREVH",
  "H[VMV[ RMMMXNZP[S[UZVY RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "JZMMR[ RWMR[P`OaMb RTEQH",
  "H[MFMb RMNOMSMUNVOWQWWVYUZS[O[MZ",
  "JZMMR[ RWMR[P`OaMb RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "I[MUWU RK[RFY[ RM@W@",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RMGWG",
  30,
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNEOGQHSHUGVE",
  "I[MUWU RK[RFY[ RY[W]V_WaYb[b",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RW[U]T_UaWbYb",
  "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH RT>QA",
  "HZVZT[P[NZMYLWLQMONNPMTMVN RTEQH",
  "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH RNAR>VA",
  "HZVZT[P[NZMYLWLQMONNPMTMVN RNHREVH",
  "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH RR?Q@RAS@R?RA",
  "HZVZT[P[NZMYLWLQMONNPMTMVN RRFQGRHSGRFRH",
  "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH RN>RAV>",
  "HZVZT[P[NZMYLWLQMONNPMTMVN RNERHVE",
  "G\\L[LFQFTGVIWKXOXRWVVXTZQ[L[ RN>RAV>",
  "IfW[WF RWZU[Q[OZNYMWMQNOONQMUMWN RbF`J",
  28,
  "I\\W[WF RWZU[Q[OZNYMWMQNOONQMUMWN RRHZH",
  "H[MPTP RW[M[MFWF RM@W@",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RMGWG",
  "H[MPTP RW[M[MFWF RN>O@QASAU@V>",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RNEOGQHSHUGVE",
  "H[MPTP RW[M[MFWF RR?Q@RAS@R?RA",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RRFQGRHSGRFRH",
  "H[MPTP RW[M[MFWF RR[P]O_PaRbTb",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RR[P]O_PaRbTb",
  "H[MPTP RW[M[MFWF RN>RAV>",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RNERHVE",
  "F[VGTFQFNGLIKKJOJRKVLXNZQ[S[VZWYWRSR RNAR>VA",
  "I\\WMW^V`UaSbPbNa RWZU[Q[OZNYMWMQNOONQMUMWN RNHREVH",
  "F[VGTFQFNGLIKKJOJRKVLXNZQ[S[VZWYWRSR RN>O@QASAU@V>",
  "I\\WMW^V`UaSbPbNa RWZU[Q[OZNYMWMQNOONQMUMWN RNEOGQHSHUGVE",
  "F[VGTFQFNGLIKKJOJRKVLXNZQ[S[VZWYWRSR RR?Q@RAS@R?RA",
  "I\\WMW^V`UaSbPbNa RWZU[Q[OZNYMWMQNOONQMUMWN RRFQGRHSGRFRH",
  "F[VGTFQFNGLIKKJOJRKVLXNZQ[S[VZWYWRSR RR\\T]U_TaRbOb",
  "I\\WMW^V`UaSbPbNa RWZU[Q[OZNYMWMQNOONQMUMWN RRGPFODPBRAUA",
  "G]L[LF RLPXP RX[XF RNAR>VA",
  "H[M[MF RV[VPUNSMPMNNMO RIAM>QA",
  "G]IJ[J RL[LF RLPXP RX[XF",
  "H[M[MF RV[VPUNSMPMNNMO RJHRH",
  "MWR[RF RMAN@P?TAV@W?",
  "MWR[RM RMHNGPFTHVGWF",
  "MWR[RF RM@W@",
  "MWR[RM RMGWG",
  "MWR[RF RN>O@QASAU@V>",
  "MWR[RM RNEOGQHSHUGVE",
  "MWR[RF RR[P]O_PaRbTb",
  "MWR[RM RR[P]O_PaRbTb",
  "MWR[RF RR?Q@RAS@R?RA",
  "MWR[RM",
  "MgR[RF RbFbUaX_Z\\[Z[",
  "MaR[RM RRFQGRHSGRFRH R\\M\\_[aYbXb R\\F[G\\H]G\\F\\H",
  "JZUFUUTXRZO[M[ RQAU>YA",
  "MWRMR_QaObNb RNHREVH",
  "G\\L[LF RX[OO RXFLR RR\\T]U_TaRbOb",
  "IZN[NF RPSV[ RVMNU RR\\T]U_TaRbOb",
  31,
  "HYW[M[MF RO>LA",
  "MXU[SZRXRF RTEQH",
  "HYW[M[MF RR\\T]U_TaRbOb",
  "MXU[SZRXRF RR\\T]U_TaRbOb",
  "HYW[M[MF RVHSK",
  "M^U[SZRXRF RZFXJ",
  "HYW[M[MF RUNTOUPVOUNUP",
  "M\\U[SZRXRF RYOZPYQXPYOYQ",
  "HYW[M[MF RJQPM",
  "MXU[SZRXRF ROQUM",
  "G]L[LFX[XF RT>QA",
  "I\\NMN[ RNOONQMTMVNWPW[ RTEQH",
  "G]L[LFX[XF RR\\T]U_TaRbOb",
  "I\\NMN[ RNOONQMTMVNWPW[ RR\\T]U_TaRbOb",
  "G]L[LFX[XF RN>RAV>",
  "I\\NMN[ RNOONQMTMVNWPW[ RNERHVE",
  "MjSFQJ R\\M\\[ R\\O]N_MbMdNePe[",
  "G]LFL[ RLINGPFTFVGWHXJX^W`VaTbQb",
  "I\\NMN[ RNOONQMTMVNWPW_VaTbRb",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RM@W@",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RMGWG",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RN>O@QASAU@V>",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RNEOGQHSHUGVE",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RQ>NA RX>UA",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RQENH RXEUH",
  "E`RPYP RRFR[ R\\FNFLGJIIMITJXLZN[\\[",
  "C`[ZY[U[SZRXRPSNUMYM[N\\P\\RRT RRQQOPNNMKMINHOGQGWHYIZK[N[PZQYRW",
  "G\\X[QQ RL[LFTFVGWHXJXMWOVPTQLQ RT>QA",
  "KXP[PM RPQQORNTMVM RTEQH",
  "G\\X[QQ RL[LFTFVGWHXJXMWOVPTQLQ RR\\T]U_TaRbOb",
  "KXP[PM RPQQORNTMVM RR\\T]U_TaRbOb",
  "G\\X[QQ RL[LFTFVGWHXJXMWOVPTQLQ RN>RAV>",
  "KXP[PM RPQQORNTMVM RNERHVE",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG RT>QA",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN RTEQH",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG RNAR>VA",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN RNHREVH",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG RR\\T]U_TaRbOb",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN RR\\T]U_TaRbOb",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG RN>RAV>",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN RNERHVE",
  "JZLFXF RR[RF RR\\T]U_TaRbOb",
  "MYOMWM RRFRXSZU[W[ RR\\T]U_TaRbOb",
  "JZLFXF RR[RF RN>RAV>",
  "M[OMWM RYFXI RRFRXSZU[W[",
  "JZLFXF RR[RF RNQVQ",
  "MYOMWM RRFRXSZU[W[ ROSUS",
  "G]LFLWMYNZP[T[VZWYXWXF RMAN@P?TAV@W?",
  "H[VMV[ RMMMXNZP[S[UZVY RMHNGPFTHVGWF",
  "G]LFLWMYNZP[T[VZWYXWXF RM@W@",
  "H[VMV[ RMMMXNZP[S[UZVY RMGWG",
  "G]LFLWMYNZP[T[VZWYXWXF RN>O@QASAU@V>",
  "H[VMV[ RMMMXNZP[S[UZVY RNEOGQHSHUGVE",
  "G]LFLWMYNZP[T[VZWYXWXF RRAP@O>P<R;T<U>T@RA",
  "H[VMV[ RMMMXNZP[S[UZVY RRHPGOEPCRBTCUETGRH",
  "G]LFLWMYNZP[T[VZWYXWXF RQ>NA RX>UA",
  "H[VMV[ RMMMXNZP[S[UZVY RQENH RXEUH",
  "G]LFLWMYNZP[T[VZWYXWXF RR[P]O_PaRbTb",
  "H[VMV[ RMMMXNZP[S[UZVY RV[T]S_TaVbXb",
  "F^IFN[RLV[[F RNAR>VA",
  "G]JMN[RQV[ZM RNHREVH",
  "I[RQR[ RKFRQYF RNAR>VA",
  "JZMMR[ RWMR[P`OaMb RNHREVH",
  "JZLFXF RR[RF RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "H\\KFYFK[Y[ RT>QA",
  "IZLMWML[W[ RTEQH",
  "H\\KFYFK[Y[ RR?Q@RAS@R?RA",
  "IZLMWML[W[ RRFQGRHSGRFRH",
  "H\\KFYFK[Y[ RN>RAV>",
  "IZLMWML[W[ RNERHVE",
  "MYR[RISGUFWF",
  "H[M[MF RMNOMSMUNVOWQWWVYUZS[O[MZ RJHRH",
  "C\\LFL[T[VZWYXWXTWRVQSPLP RFKFIGGIFSFUGVHWJWLVNUOSP",
  "G\\VFLFL[R[UZWXXVXSWQUORNLN",
  "H[WFMFM[ RMNOMSMUNVOWQWWVYUZS[O[MZ",
  "H]MFM[S[VZXXYVYSXQVOSNMN",
  "IZNMN[S[UZVXVUUSSRNR",
  "I^MHNGQFSFVGXIYKZOZRYVXXVZS[Q[NZMY",
  "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH RMHKGJEKCLB",
  "HZVZT[P[NZMYLWLQMONNPMTMVN RTMTIUGWFYF",
  28,
  "C\\FKFIGGIFQFTGVIWKXOXRWVVXTZQ[L[LF",
  "H]NFXFX[R[OZMXLVLSMQOORNXN",
  "I\\MFWFW[ RWNUMQMONNOMQMWNYOZQ[U[WZ",
  "I\\Q[T[VZWYXWXQWOVNTMQMONNOMQMWNYOZQ[T\\V]W_VaTbPbNa",
  "I\\WPPP RM[W[WFMF",
  "F^MHNGQFSFVGXIYKZOZRYVXXVZS[Q[NZLXKVJRZP",
  "G[PPTP RWGUFPFNGMHLJLLMNNOPPMQLRKTKWLYMZO[U[WZ",
  "HZTPMP RM[MFWF RM[M_LaJbHb",
  "MYOMWM RR[RISGUFWF RR[R_QaObMb",
  "F[VGTFQFNGLIKKJOJRKVLXNZQ[S[VZWYWRSR RMHKGJEKCLB",
  "I[KFU[U_TaRbPaO_O[YF",
  "D`I[IF RIOJNLMOMQNRPRXSZU[X[ZZ[Y\\W\\P[NZM",
  "MZRFRWSYTZV[X[",
  "MWR[RF RNPVP",
  "G_L[LF RX[OO RLRWGYF[G\\I\\K",
  "IZNMN[ RPSV[ RVMNU RNMNIOGQFSF",
  "MXU[SZRXRF RNOVO",
  "JZRMM[ RMFOFPGRMW[ RNLTH",
  "Ca\\F\\[ R\\XZZX[V[TZSYRWRF RRWQYPZN[L[JZIYHWHF",
  "G]L[LFX[XF RL[L_KaIbGb",
  "I\\NMN[ RNOONQMTMVNWPWb",
  32,
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RVGXFYDXBWA",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RUNWMXKWIVH",
  "DaSGQFMFKGIIHMHTIXKZM[Q[SZUXVTVMUISGUFYF[G\\I\\b",
  "E^RNPMMMKNJOIQIWJYKZM[P[RZSYTWTQSORNTMVMXNYPYb",
  "C\\LFL[ RFKFIGGIFTFVGWHXJXMWOVPTQLQ",
  "H[MMMb RMNOMSMUNVOWQWWVYUZS[O[MZ RRMRISGUFWF",
  "G\\LFL[ RQVXb RLKTKVLWMXOXRWTVUTVLV",
  "H\\XZU[P[NZMYLWLUMSNRPQTPVOWNXLXJWHVGTFOFLG",
  "IZVZT[P[NZMXMWNUPTSTUSVQVPUNSMPMNN",
  "H[W[L[SPLFWF",
  "JYWbUbSaR_RIQGOFMGLIMKOLQKRI",
  "MYOMWM RRFRXSZU[W[ RW[W_VaTbRb",
  "HZR[RF RKKKILGNFXF",
  "MYOMWM RWFUFSGRIRXSZU[W[",
  "JZLFXF RR[RF RR[R_SaUbWb",
  "G]LFLWMYNZP[T[VZWYXWXF RXFZE[CZAY@",
  "H[VMV[ RMMMXNZP[S[UZVY RVMXLYJXHWG",
  "F^ZFUFUJWKYMZPZUYXWZT[P[MZKXJUJPKMMKOJOFJF",
  "G]LFLWMYNZP[T[VZXXYVYIXGWF",
  "I`RQR[ RKFRQXGZF\\G]I]K",
  "J^MMR[ RMbOaP`R[VNXMZN[P[R",
  "H\\KFYFK[Y[ RNPVP",
  "IZLMWML[W[ RNTVT",
  2,
  "H\\YFLFSNPNNOMPLRLWMYNZP[V[XZYY",
  "JZWMNMUVRVPWOXNZN^O`PaRbUbWa",
  "JZMMVMOTSTUUVWVXUZS[Q[O\\N^N_OaQbVb",
  "H\\LHMGOFTFVGWHXJXLWOK[X[ RNSVS",
  "H\\WFMFLPMOONTNVOWPXRXWWYVZT[O[MZLY",
  "JZVMOMNSPRSRUSVUVXUZS[P[NZ",
  "J^MZP[T[WZYXZVZSYQWOTNPNPF RLITI",
  "H[MMMb RMONNPMTMVNWPWSVUM^",
  "MWRFRb",
  "JZOFOb RUFUb",
  "MWRFRb ROWUW ROQUQ",
  "MWRYSZR[QZRYR[ RRSQGRFSGRSRF",
  "GpL[LFQFTGVIWKXOXRWVVXTZQ[L[ R_FmF_[m[ Rb>fAj>",
  "GmL[LFQFTGVIWKXOXRWVVXTZQ[L[ R_MjM_[j[ RaEeHiE",
  "ImW[WF RWZU[Q[OZNYMWMQNOONQMUMWN R_MjM_[j[ RaEeHiE",
  "HiW[M[MF RdFdUcXaZ^[\\[",
  "HcW[M[MF R^M^_]a[bZb R^F]G^H_G^F^H",
  "MbU[SZRXRF R]M]_\\aZbYb R]F\\G]H^G]F]H",
  "GmL[LFX[XF RhFhUgXeZb[`[",
  "GgL[LFX[XF RbMb_aa_b^b RbFaGbHcGbFbH",
  "IfNMN[ RNOONQMTMVNWPW[ RaMa_`a^b]b RaF`GaHbGaFaH",
  "I[MUWU RK[RFY[ RN>RAV>",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNERHVE",
  "MWR[RF RN>RAV>",
  "MWR[RM RNERHVE",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RN>RAV>",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RNERHVE",
  "G]LFLWMYNZP[T[VZWYXWXF RN>RAV>",
  "H[VMV[ RMMMXNZP[S[UZVY RNERHVE",
  "G]LFLWMYNZP[T[VZWYXWXF RN?O@NAM@N?NA RV?W@VAU@V?VA RM;W;",
  "H[VMV[ RMMMXNZP[S[UZVY RNFOGNHMGNFNH RVFWGVHUGVFVH RM@W@",
  "G]LFLWMYNZP[T[VZWYXWXF RN?O@NAM@N?NA RV?W@VAU@V?VA RT9Q<",
  "H[VMV[ RMMMXNZP[S[UZVY RNFOGNHMGNFNH RVFWGVHUGVFVH RT>QA",
  "G]LFLWMYNZP[T[VZWYXWXF RN?O@NAM@N?NA RV?W@VAU@V?VA RN9R<V9",
  "H[VMV[ RMMMXNZP[S[UZVY RNFOGNHMGNFNH RVFWGVHUGVFVH RN>RAV>",
  "G]LFLWMYNZP[T[VZWYXWXF RN?O@NAM@N?NA RV?W@VAU@V?VA RP9S<",
  "H[VMV[ RMMMXNZP[S[UZVY RNFOGNHMGNFNH RVFWGVHUGVFVH RP>SA",
  33,
  "I[MUWU RK[RFY[ RN?O@NAM@N?NA RV?W@VAU@V?VA RM;W;",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNFOGNHMGNFNH RVFWGVHUGVFVH RM@W@",
  "I[MUWU RK[RFY[ RR?Q@RAS@R?RA RM;W;",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RRFQGRHSGRFRH RM@W@",
  "F`JURU RRPYP RH[OF\\F RRFR[\\[ RO@Y@",
  "D`INKMOMQNRP R[ZY[U[SZRXRPSNUMYM[N\\P\\RRSKSITHVHXIZK[O[QZRX RMGWG",
  "F[VGTFQFNGLIKKJOJRKVLXNZQ[S[VZWYWRSR RSV[V",
  "I\\WMW^V`UaSbPbNa RWZU[Q[OZNYMWMQNOONQMUMWN RS^[^",
  "F[VGTFQFNGLIKKJOJRKVLXNZQ[S[VZWYWRSR RN>RAV>",
  "I\\WMW^V`UaSbPbNa RWZU[Q[OZNYMWMQNOONQMUMWN RNERHVE",
  "G\\L[LF RX[OO RXFLR RN>RAV>",
  "IZN[NF RPSV[ RVMNU RJANDRA",
  "G]R[P]O_PaRbTb RPFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF",
  "H[R[P]O_PaRbTb RP[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[",
  "G]R[P]O_PaRbTb RPFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RM@W@",
  "H[R[P]O_PaRbTb RP[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RMGWG",
  "H\\KFXFQNTNVOWPXRXWWYVZT[N[LZKY RN>RAV>",
  "JZMMVMOVRVTWUXVZV^U`TaRbObMa RNERHVE",
  "MWRMR_QaObNb RNERHVE",
  "GpL[LFQFTGVIWKXOXRWVVXTZQ[L[ R_FmF_[m[",
  "GmL[LFQFTGVIWKXOXRWVVXTZQ[L[ R_MjM_[j[",
  "ImW[WF RWZU[Q[OZNYMWMQNOONQMUMWN R_MjM_[j[",
  "F[VGTFQFNGLIKKJOJRKVLXNZQ[S[VZWYWRSR RT>QA",
  "I\\WMW^V`UaSbPbNa RWZU[Q[OZNYMWMQNOONQMUMWN RTEQH",
  "CaH[HF RHPTP RTFTXUZW[Z[\\Z]X]M",
  "G\\LFLb RLINGPFTFVGWHXJXOWRUUL^",
  "G]L[LFX[XF RP>SA",
  "I\\NMN[ RNOONQMTMVNWPW[ RPESH",
  "I[MUWU RK[RFY[ RZ9X< RR;P<O>P@RAT@U>T<R;",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RZ@XC RRBPCOEPGRHTGUETCRB",
  "F`JURU RRPYP RH[OF\\F RRFR[\\[ RV>SA",
  "D`INKMOMQNRP R[ZY[U[SZRXRPSNUMYM[N\\P\\RRSKSITHVHXIZK[O[QZRX RTEQH",
  "G]ZFJ[ RP[NZLXKTKMLINGPFTFVGXIYMYTXXVZT[P[ RT>QA",
  "H[XMK[ RP[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RTEQH",
  "I[MUWU RK[RFY[ ROAL> RVAS>",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR ROHLE RVHSE",
  "I[MUWU RK[RFY[ RNAO?Q>S>U?VA",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNHOFQESEUFVH",
  "H[MPTP RW[M[MFWF ROAL> RVAS>",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT ROHLE RVHSE",
  "H[MPTP RW[M[MFWF RNAO?Q>S>U?VA",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RNHOFQESEUFVH",
  "MWR[RF ROAL> RVAS>",
  "MWR[RM ROHLE RVHSE",
  "MWR[RF RNAO?Q>S>U?VA",
  "MWR[RM RNHOFQESEUFVH",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF ROAL> RVAS>",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ ROHLE RVHSE",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RNAO?Q>S>U?VA",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RNHOFQESEUFVH",
  "G\\X[QQ RL[LFTFVGWHXJXMWOVPTQLQ ROAL> RVAS>",
  "KXP[PM RPQQORNTMVM RPHME RWHTE",
  "G\\X[QQ RL[LFTFVGWHXJXMWOVPTQLQ RNAO?Q>S>U?VA",
  "KXP[PM RPQQORNTMVM ROHPFRETEVFWH",
  "G]LFLWMYNZP[T[VZWYXWXF ROAL> RVAS>",
  "H[VMV[ RMMMXNZP[S[UZVY ROHLE RVHSE",
  "G]LFLWMYNZP[T[VZWYXWXF RNAO?Q>S>U?VA",
  "H[VMV[ RMMMXNZP[S[UZVY RNHOFQESEUFVH",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG RS`SaRcQd",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN RS`SaRcQd",
  "JZLFXF RR[RF RS`SaRcQd",
  "MYOMWM RRFRXSZU[W[ RU`UaTcSd",
  "I]VRXTYVY[X]V_T`Lb RLHMGOFUFWGXHYJYNXPVRTSNU",
  "J[UWVXWZW]V_U`SaMb RMNOMSMUNVOWQWTVVUWSXOY",
  "G]L[LF RLPXP RX[XF RN>RAV>",
  "H[M[MF RV[VPUNSMPMNNMO RI>MAQ>",
  "G]L[LFX[XF RX[Xb",
  "IbWFWXXZZ[\\[^Z_X^V\\UZVV^ RWNUMQMONNOMQMWNYOZQ[T[VZWX",
  "G]NFLGKIKKLMMNOO RVFXGYIYKXMWNUO ROOUOWPXQYSYWXYWZU[O[MZLYKWKSLQMPOO",
  "J[MJMMNORQVOWMWJ RPQTQVRWTWXVZT[P[NZMXMTNRPQ",
  "H\\KFYFK[Y[ RY[Y_XaVbTb",
  "IZLMWML[W[ RW[W_VaTbRb",
  "I[MUWU RK[RFY[ RR?Q@RAS@R?RA",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RRFQGRHSGRFRH",
  "H[MPTP RW[M[MFWF RR\\T]U_TaRbOb",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RR\\T]U_TaRbOb",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RN?O@NAM@N?NA RV?W@VAU@V?VA RM;W;",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RNFOGNHMGNFNH RVFWGVHUGVFVH RM@W@",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RMAN@P?TAV@W? RM;W;",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RMHNGPFTHVGWF RM@W@",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RR?Q@RAS@R?RA",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RRFQGRHSGRFRH",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RR?Q@RAS@R?RA RM;W;",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RRFQGRHSGRFRH RM@W@",
  "I[RQR[ RKFRQYF RM@W@",
  "JZMMR[ RWMR[P`OaMb RMGWG",
  "M]RFRXSZU[W[YZZXYVWUUVQ^",
  "IbNMN[ RNOONQMTMVNWPWXXZZ[\\[^Z_X^V\\UZVV^",
  "M]OMWM RRFRXSZU[W[YZZXYVWUUVQ^",
  "MWRMR_QaObNb",
  "D`R[RF RRZP[L[JZIYHWHQIOJNLMPMRN RTMXMZN[O\\Q\\W[YZZX[T[RZ",
  "D`RMRb RRZP[L[JZIYHWHQIOJNLMPMRN RTMXMZN[O\\Q\\W[YZZX[T[RZ",
  "I[MUWU RK[RFY[ RXCL`",
  "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH RXCL`",
  "HZVZT[P[NZMYLWLQMONNPMTMVN RWHM`",
  "HYW[M[MF RIOQO",
  "JZLFXF RR[RF RXCL`",
  "J[P[R^T_W_ RNZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN",
  "IZLMWML[N[P\\R^T_W_",
  "J^MGPFTFWGYIZKZNYPWRTSPSP[",
  "J^NNPMTMVNWOXQXSWUVVTWPWP[",
  "G\\SPVQWRXTXWWYVZT[L[LFSFUGVHWJWLVNUOSPLP RIUOU",
  "G]IM[M RLFLWMYNZP[T[VZWYXWXF",
  "I[Y[RFK[",
  "H[MPTP RW[M[MFWF RXCL`",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RWHM`",
  "JZUFUUTXRZO[M[ RQPYP",
  "MWRMR_QaObNb ROTUT RRFQGRHSGRFRH",
  "G]XFX^Y`Za\\b^b RXIVGTFPFNGLIKMKTLXNZP[T[VZXX",
  "I\\WMW^X`Ya[b]b RWZU[Q[OZNYMWMQNOONQMUMWN",
  "G\\X[QQ RL[LFTFVGWHXJXMWOVPTQLQ RIQOQ",
  "KXP[PM RPQQORNTMVM RMTUT",
  "I[KIYI RRQR[ RKFRQYF",
  "JZLQXQ RMMR[ RWMR[P`OaMb",
  "H[MMMXNZP[T[VZ RMNOMTMVNWPWRVTTUOUMV",
  34,
  "G\\K[NQOOPNRMTMVNWOXRXVWYVZT[R[PZOYNWMPLNJM",
  "H[RFPFNGMIM[ RMNOMSMUNVOWQWWVYUZS[O[MZ",
  "J\\NNPMTMVNWOXQXWWYVZT[P[NZ",
  "HZVNTMPMNNMOLQLWMYNZP[S[UZVXUVSUQVM^",
  "I\\W[WF RWZU[Q[OZNYMWMQNOONQMUMWN RW[W_XaZb\\b",
  "I\\\\FZFXGWIW[ RWZU[Q[OZNYMWMQNOONQMUMWN",
  "I[NZP[T[VZWXWPVNTMPMNNMPMRWT",
  33,
  "IbNNPMTMVNWPWXVZT[P[NZMXMV\\S\\U]W_X`X",
  35,
  "J[TTVSWQWPVNTMPMNN RRTTTVUWWWXVZT[P[NZ",
  "JaRTTTVUWWWXVZT[P[NZ RNNPMTMVNWPWQVSTT[S[U\\W^X_X",
  "H[TTVSWQWPVNTMPMNNMOLRLVMYNZP[T[VZWXWWVUTTRT",
  "MWRMR_QaObNb ROTUT",
  "I\\WMW^V`UaSbPbNa RWZU[Q[OZNYMWMQNOONQMUMWN RWMWIXGZF\\F",
  "I\\WYVZT[P[NZMXMQNOONQMWMW^V`UaSbMb",
  "HZUNSMPMNNMOLQLWMYNZP[T[VZVUSU",
  "JZMMU[U_TaRbPaO_O[WM",
  "JZMMTVUXTZR[PZOXPVWM",
  "I\\WMWb RNMNXOZQ[T[VZWY",
  "H[RFPFNGMIM[ RV[VPUNSMPMNNMO",
  "H[RFPFNGMIM[ RV[VPUNSMPMNNMO RV[V_UaSbQb",
  "MWR[RM ROTUT RRFQGRHSGRFRH",
  36,
  "MWR[RM RU[O[ RUMOM",
  "MXU[SZRXRF RMONNPMTOVNWM",
  "IYU[SZRXRF RRQQOONMOLQMSOTWT",
  "MXRFR_SaUbWb",
  "GZLFLXMZO[ RLMVMOVRVTWUXVZV^U`TaRbObMa",
  "D`[M[[ R[YZZX[U[SZRXRM RRXQZO[L[JZIXIM",
  "D`[M[[ R[YZZX[U[SZRXRM RRXQZO[L[JZIXIM R[[[b",
  "D`I[IM RIOJNLMOMQNRPR[ RRPSNUMXMZN[P[[ R[[[_ZaXbVb",
  "I\\NMN[ RNOONQMTMVNWPW[ RN[N_MaKbIb",
  "I\\NMN[ RNOONQMTMVNWPW[ RW[W_XaZb\\b",
  "H[M[MMV[VM",
  37,
  "E]RTXT RRMR[ RZMMMKNJOIQIWJYKZM[Z[",
  "G]RTRXSZU[V[XZYXYQXOWNUMOMMNLOKQKXLZN[O[QZRX",
  38,
  "LYTMT[ RTWSYRZP[N[",
  "LYTMT[ RTWSYRZP[N[ RTMTF",
  "LYTMT[ RTWSYRZP[N[ RT[T_UaWbYb",
  "KXP[PM RPQQORNTMVM RP[Pb",
  "KXP[PM RPQQORNTMVM RP[P_QaSbUb",
  "KXM[S[ RVMTMRNQOPRP[",
  "LYW[Q[ RNMPMRNSOTRT[",
  "I[RUW[ RN[NMTMVNWPWRVTTUNU",
  "I[RSWM RNMN[T[VZWXWVVTTSNS",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN RN[N_OaQbSb",
  "KYWFUFSGRIR_QaObMb",
  "MWRMR_QaObNb ROTUT RRMRISGUFWF",
  "KYMFOFQGRIRXSZU[W[",
  "KYWFUFSGRIR_QaObMaL_M]O\\V\\",
  "KWU[M[ RRbRPQNOMMM",
  "MYOMWM RRFR_SaUbWb",
  "H[JRYR RVMV[ RMMMXNZP[S[UZVY",
  "I\\XMUMUPWRXTXWWYVZT[Q[OZNYMWMTNRPPPMMM",
  "H[MMMXNZP[S[UZVYWWWPVNUM",
  "JZW[RMM[",
  "G]Z[VMRWNMJ[",
  "JZW[RM RM[RMTHUGWF",
  "KYRTR[ RMMRTWM",
  "IZLMWML[W[ RW[W_XaZb\\b",
  "IZLMWML[T[VZWXVVTURVN^",
  "JZMMVMOVRVTWUXVZV^U`TaRbObMa",
  "JZMMVMOVRVTWUXVZV^U`TaRbPbNaM_N]P\\R]Uc",
  "J^MGPFTFWGYIZKZNYPWRTSPSP[",
  "FZWGTFPFMGKIJKJNKPMRPSTST[",
  "J^MZP[T[WZYXZVZSYQWOTNPNPF",
  "F[WHVGSFQFNGLIKKJOJYK]L_NaQbSbVaW`",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RROQPRQSPRORQ",
  "I[STVUWWWXVZT[N[NMSMUNVPVQUSSTNT",
  "I\\PTNUMWMXNZP[T[VZWYXVXRWOVNTMPMNNMPMQNSPTRT",
  "HZUNSMPMNNMOLQLWMYNZP[T[VZVUSU RUMUIVGXFZF",
  "H[MTVT RMMM[ RVMV[",
  "LXRMR_QaObMaL_M]O\\V\\ RRFQGRHSGRFRH",
  "J[VMVb RTUNM RN[VS",
  "JYOMO[V[",
  "I\\WMWb RWZU[Q[OZNYMWMQNOONQMUMWN RWMWIXGZF\\F",
  "J^MGPFTFWGYIZKZNYPWRTSPSP[ RLXTX",
  "FZWGTFPFMGKIJKJNKPMRPSTST[ RPXXX",
  "D`R[RF RRM]MR[][ RRZP[L[JZIYHWHQIOJNLMPMRN",
  "E`RFR[ RRNPMMMKNJOIQIWJYKZM[P[RZ RRM\\MUVXVZW[X\\Z\\^[`ZaXbUbSa",
  "D`R[RF RRM]MR[Z[\\Z]X\\VZUXVT^ RRZP[L[JZIYHWHQIOJNLMPMRN",
  "G^IMQM RLFLXMZO[QZS[W[YZZXZWYUWTTTRSQQQPRNTMWMYN",
  "I[KMTM RNFNXOZQ[T[ RYFWFUGTIT_SaQbOb",
  "F^HMPM RKFKXLZN[P[RZ RZNXMTMRNQOPQPWQYRZT[W[YZZXYVWUUVQ^",
  "F]HMPMP[ RK[KILGNFPF RPOQNSMVMXNYPY_XaVbTb",
  "G^LFLXMZO[QZS[W[YZZXZWYUWTTTRSQQQPRNTMWMYN",
  "H^MM[MP[ RMFMXNZP[[[",
  "G]JSN[RUV[ZS RJFNNRHVNZF",
  "G]XXXSLSLX RXKXFLFLK",
  "I\\WMWb RNMNXOZQ[T[VZWY RNMNIMGKFIF",
  "I\\\\bZbXaW_WM RNMNXOZQ[T[VZWY RNMNIMGKFIF",
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  "H[MFM[ RXPMP",
  "IZNTVT RNMN[",
  "G]R[RF RKOKFYFYO",
  "I[R[RF RMOMFWFWO",
  "MWSFQJ",
  "MWS[Q_",
  "G]LFL[XFX[",
  "H\\MMM[WMW[",
  23,
  23,
  "NVR`RcSdTd",
  "J\\NZP[T[VZWYXWXQWOVNTMPMNN",
  "HZVZT[P[NZMYLWLQMONNPMTMVN RRSQTRUSTRSRU",
  "J\\NZP[T[VZWYXWXQWOVNTMPMNN RRSQTRUSTRSRU",
  "MWSZS[R]Q^ RRNSORPQORNRP",
  23,
  23,
  23,
  23,
  23,
  25,
  "LXNFOGNHMGNFNH RVFWGVHUGVFVH RT>QA",
  "G[MUWU RK[RFY[ RMEJH",
  26,
  "B[MPTP RW[M[MFWF RHEEH",
  "A]L[LF RLPXP RX[XF RGEDH",
  "GWR[RF RMEJH",
  24,
  "B]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RHEEH",
  24,
  "@[RQR[ RKFRQYF RFECH",
  "@^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RFECH",
  "MXRMRXSZU[ RNFOGNHMGNFNH RVFWGVHUGVFVH RT>QA",
  3,
  4,
  "HZM[MFXF",
  "I[K[RFY[K[",
  6,
  "H\\KFYFK[Y[",
  7,
  "F^OPUP RPFTFVGXIYKZNZSYVXXVZT[P[NZLXKVJSJNKKLINGPF",
  8,
  9,
  "I[K[RFY[",
  10,
  "G]L[LFX[XF",
  "H[L[W[ RLFWF RUPNP",
  11,
  "G]L[LFXFX[",
  12,
  24,
  "H[W[L[SPLFWF",
  13,
  15,
  "G]R[RF RPITIWJYLZNZRYTWVTWPWMVKTJRJNKLMJPI",
  14,
  "G]R[RF RHFJGKIKNLQMROSUSWRXQYNYIZG\\F",
  "F^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[",
  27,
  "I[RQR[ RKFRQYF RN?O@NAM@N?NA RV?W@VAU@V?VA",
  39,
  40,
  41,
  42,
  "H[MMMXNZP[S[UZVYWWWPVNUM RNFOGNHMGNFNH RVFWGVHUGVFVH RT>QA",
  34,
  "H[SOUPVQWSWWVYUZS[P[NZMY RKbLaM_MINGPFSFUGVIVLUNSOQO",
  "JZRYRb RLMMMNNRYWM",
  "H[SMPMNNMOLQLWMYNZP[S[UZVYWWWQVOUNSMPLNKMINGPFTFVG",
  35,
  "HZMFWFPMNPMSMWNYOZQ[S[U\\V^V_UaSbRb",
  "I\\NMN[ RNOONQMTMVNWPWb",
  "H[LPWP RPFSFUGVHWKWVVYUZS[P[NZMYLVLKMHNGPF",
  36,
  31,
  "JZRMM[ RMFOFPGRMW[",
  "H^MMMb RWXXZZ[ RMXNZP[T[VZWXWM",
  "J[MMR[WPWOVM",
  "HZMFWF RQFOGNINLONQOUO RQOOPNQMSMWNYOZQ[S[U\\V^V_UaSbRb",
  19,
  "F]VMV[ ROMOXNZL[ RZMMMKNJP",
  "H\\MbMQNOONQMTMVNWOXQXWWYVZT[Q[OZMX",
  "HZVNTMPMNNMOLQLWMYNZP[S[U\\V^V_UaSb",
  "H\\YMPMNNMOLQLWMYNZP[S[UZVYWWWQVOUNSM",
  "H\\LPMNOMXM RRMRXSZU[",
  "H[MMMXNZP[S[UZVYWWWPVNUM",
  "G]MMLNKPKVLXNZP[T[VZXXYVYPXNVMUMSNRPRb",
  "IZWMLb RLMNNOPT_UaWb",
  "G]RMRb RKMKVLXNZP[T[VZXXYVYM",
  43,
  "LXNFOGNHMGNFNH RVFWGVHUGVFVH RRMRXSZU[",
  "H[MMMXNZP[S[UZVYWWWPVNUM RNFOGNHMGNFNH RVFWGVHUGVFVH",
  29,
  44,
  45,
  "G\\L[LF RXFLR ROOX[Qb",
  "H[SOUPVQWSWWVYUZS[P[NZMXMINGPFSFUGVIVLUNSOQO",
  "H[JPKQLSLVMYNZP[S[UZVYWVWKVHUGSFPFNGMHLJLLMNNOPPWP",
  "I\\KFMFOGQIRKR[ RRKSHTGVFWFYGZI",
  "NiTEQH RXFZF\\G^I_K_[ R_K`HaGcFdFfGgI",
  "I\\KFMFOGQIRKR[ RRKSHTGVFWFYGZI RN?O@NAM@N?NA RV?W@VAU@V?VA",
  38,
  "F^RTRX R[MIM RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM",
  "IZLMNNOPOXNZM[LZLXMVVRWPWNVMUNTPTXUZW[V^U`TaRb",
  "G]R[Rb RPFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF",
  "H[R[Rb RP[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[",
  "FZWFQFNGLIKKJOJRKVLXNZQ[R[T\\U^U_TaSbQb",
  "HZVMPMNNMOLQLWMYNZP[R[T\\U^U_TaRbPb",
  "HZTPMP RM[MFWF",
  "MZVPRP RWFUFSGRIR_QaOb",
  "H\\MFOGPILSXNTXUZW[",
  "I[RFMPWPR[",
  "H\\NGNL RXIULTNTW RKIMGPFTFVGXIYKZOZUYYX[",
  "H\\L[UR RR[WV RLMPNSPURWVXZXb",
  "CaRWRR R\\XY]V`SaMa RLFJGHIGLGUHXJZL[N[PZQYRWSYTZV[X[ZZ\\X]U]L\\IZGXF",
  "G]RTRX RXZW\\S`PaOa RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM",
  "G]XFXb RPFNGLIKMKTLXNZP[T[VZXX",
  "I\\WMWb RQMONNOMQMWNYOZQ[T[VZWY",
  "F]KFK[ RKQMOPNTNVOXQYTYWXZW\\U^R`Nb",
  "I[WLWMVPTRRSPSNRMPMONMPLRLTMVPWSWWVYUZS[M[",
  "F]KHLGOFTFWGXHYJYLXOVQJ[N^Q_V_Y^",
  "J[NNPMTMVNWPWRVTTVN[P]R^U^W]",
  "G]I[[[ RIFJFLGXZZ[ R[FZFXGLZJ[",
  "H[KMMNVZX[K[MZVNXM",
  "G\\XEVFOFMGLHKJKWLYMZO[T[VZWYXWXPWNVMTLNLLMKN",
  "H[WEVFTGPGNHMILKLWMYNZP[S[UZVYWWWQVOUNSMOMMNLO",
  "G]RFRb RKQKMYMYQ",
  "I[MMWM RRFRb",
  "IZLMNNOPOXNZM[LZLXMVVRWPWNVMUNTPTXUZW[",
  "H\\WbQbOaN`M^MQNOONQMTMVNWOXQXWWYVZT[Q[OZMX",
  17,
  18,
  32,
  "HZLTST RVZT[P[NZMYLWLQMONNPMTMVN",
  "J\\XTQT RNZP[T[VZWYXWXQWOVNTMPMNN",
  "G\\LFL[ RLKTKVLWMXOXRWTVUTVLV",
  "H[MFMb RMNOMSMUNVOWQWWVYUZS[O[MZ",
  5,
  "F^K[KFRMYFY[",
  "G]LbLMRSXMX[",
  "G\\J`S` RMbMQNOONQMTMVNWOXQXWWYVZT[Q[OZMX",
  "I^MYNZQ[S[VZXXYVZRZOYKXIVGSFQFNGMH",
  "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH RROQPRQSPRORQ",
  "I^MYNZQ[S[VZXXYVZRZOYKXIVGSFQFNGMH RROQPRQSPRORQ",
  "H[MPTP RW[M[MFWF RP>SA",
  "H[MPTP RW[M[MFWF RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "JbLFXF RR[RF RRMXM[N]P^S^\\]_[aXbVb",
  "HZM[MFXF RT>QA",
  "F[JPTP RWYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG",
  8,
  27,
  "JZUFUUTXRZO[M[",
  "AbC[D[FZGXILJILGOFRFR[X[[Z]X^V^S]Q[OXNRN",
  "AbF[FF RRFR[X[[Z]X^V^S]Q[OXNFN",
  "JbLFXF RR[RF RRMXM[N]P^S^[",
  "G\\L[LF RX[OO RXFLR RT>QA",
  "G]LFL[XFX[ RP>SA",
  "G[KFRT RYFPXNZL[K[ RN>O@QASAU@V>",
  "G]R[R` RLFL[X[XF",
  3,
  "G\\VFLFL[R[UZWXXVXSWQUORNLN",
  4,
  "HZM[MFXF",
  "F^[`[[I[I` RW[WFRFPGOHNJL[",
  6,
  "BbOOF[ RR[RF RRRFF R^[UO R^FRR",
  "I]PPTP RMGOFTFVGWHXJXLWNVOTPWQXRYTYWXYWZU[O[MZ",
  "G]LFL[XFX[",
  "G]LFL[XFX[ RN>O@QASAU@V>",
  9,
  "F\\W[WFTFQGOINLLXKZI[H[",
  10,
  7,
  11,
  "G]L[LFXFX[",
  12,
  5,
  13,
  "G[KFRT RYFPXNZL[K[",
  "G]R[RF RPITIWJYLZNZRYTWVTWPWMVKTJRJNKLMJPI",
  14,
  "G]XFX[ RLFL[Z[Z`",
  "H\\WFW[ RLFLNMPNQPRWR",
  "CaRFR[ RHFH[\\[\\F",
  "CaRFR[ RHFH[\\[\\F R\\[^[^`",
  "F]HFMFM[S[VZXXYVYSXQVOSNMN",
  "Da\\F\\[ RIFI[O[RZTXUVUSTQROONIN",
  "H]MFM[S[VZXXYVYSXQVOSNMN",
  "I^ZQPQ RMHNGQFSFVGXIYKZOZRYVXXVZS[Q[NZMY",
  "CaHFH[ ROPHP RTFXFZG\\I]M]T\\XZZX[T[RZPXOTOMPIRGTF",
  "G\\RQK[ RW[WFOFMGLHKJKMLOMPOQWQ",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR",
  "H[WEVFTGPGNHMILKLWMYNZP[S[UZVYWWWQVOUNSMOMMNLO",
  "I[STVUWWWXVZT[N[NMSMUNVPVQUSSTNT",
  "JYO[OMWM",
  "H[WOVNTMPMNNMOLQLWMYNZP[S[UZVYWWWJVHUGSFOFMG",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT",
  "F^QTJ[ RRUJM RRMR[ RZ[ST RZMRU",
  "K[RTTT RNNPMTMVNWPWQVSTTVUWWWXVZT[P[NZ",
  "H\\MMM[WMW[",
  "H\\MMM[WMW[ RNEOGQHSHUGVE",
  31,
  "I[V[VMSMQNPPOXNZL[",
  "G]L[LMRXXMX[",
  "H[MTVT RMMM[ RVMV[",
  19,
  "H[M[MMVMV[",
  "H[MMMb RMNOMSMUNVOWQWWVYUZS[O[MZ",
  17,
  "KYMMWM RRMR[",
  "JZMMR[ RWMR[P`OaMb",
  38,
  "IZL[WM RLMW[",
  "I\\WMW[ RNMN[Y[Y`",
  "J\\VMV[ RNMNROTQUVU",
  "F^RMR[ RKMK[Y[YM",
  "F^RMR[ RKMK[Y[YM RY[[[[`",
  "HZJMNMN[S[UZVXVUUSSRNR",
  "F^YMY[ RKMK[P[RZSXSURSPRKR",
  "IZNMN[S[UZVXVUUSSRNR",
  "J\\XTQT RNNPMTMVNWOXQXWWYVZT[P[NZ",
  "E_JTPT RJMJ[ RT[RZQYPWPQQORNTMWMYNZO[Q[WZYYZW[T[",
  "I[RUM[ RV[VMPMNNMPMRNTPUVU",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RPESH",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "M^OKXK RRFR[ RRSSRUQWQYRZTZ[Y^WaVb",
  "JYO[OMWM RTEQH",
  "HZLTST RVZT[P[NZMYLWLQMONNPMTMVN",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN",
  "MWR[RM RRFQGRHSGRFRH",
  "LXNFOGNHMGNFNH RVFWGVHUGVFVH RR[RM",
  18,
  "E^H[JZKXLPMNOMRMR[W[YZZXZUYSWRRR",
  "D^IMI[ RRMR[W[YZZXZVYTWSIS",
  "M^OKXK RRFR[ RRSSRUQWQYRZTZ[",
  "IZNMN[ RPSV[ RVMNU RTEQH",
  "H\\MMM[WMW[ RPESH",
  "JZMMR[ RWMR[P`OaMb RNEOGQHSHUGVE",
  "H]R[R` RMMM[W[WM",
  "CaRWRR RLFJGHIGLGUHXJZL[N[PZQYRWSYTZV[X[ZZ\\X]U]L\\IZGXF",
  43,
  "F]IIVI RMFM[S[VZXXYVYSXQVOSNMN",
  "HZJMTM RNFN[S[UZVXVUUSSRNR",
  "D`IFI[ RYPIP R\\Y[ZX[V[SZQXPVOROOPKQISGVFXF[G\\H",
  "F^KMK[ RWTKT RZZX[T[RZQYPWPQQORNTMXMZN",
  "F^LSXS RRSR[ RH[RF\\[",
  "I[NUVU RRUR[ RK[RMY[",
  "AbF[FF RFS\\S RVSV[ RL[VF`[",
  "E_J[JM RVUV[ RZUJU RO[VM][",
  "E_R[RPJFZFRP RI[IVJSLQOPUPXQZS[V[[",
  "G]R[RTLMXMRT RK[KXLVMUOTUTWUXVYXY[",
  "AcF[FF RFPSP RV[VPNF^FVP RM[MVNSPQSPYP\\Q^S_V_[",
  "DaI[IM RITST RV[VTPM\\MVT RO[OXPVQUSTYT[U\\V]X][",
  "H\\OPSP RNAQFSBTAUA RLGNFSFUGVHWJWLVNUOSPVQWRXTXWWYVZT[O[M\\L^L_MaObWb",
  "J[RTTT ROHRMTIUHVH RNNPMTMVNWPWQVSTTVUWWWXVZT[Q[O\\N^N_OaQbVb",
  "G]R[RF RHFJGKIKNLQMROSUSWRXQYNYIZG\\F",
  "G]RMRb RKMKVLXNZP[T[VZXXYVYM",
  32,
  37,
  "I[KFR[YF",
  20,
  "I[KFR[YF ROAL> RVAS>",
  "JZMMR[WM ROHLE RVHSE",
  "GmPFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF R`Me[ RjMe[c`ba`b",
  "HkP[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ R^Mc[ RhMc[a``a^b",
  "CaRXR^ RRCRI RMFJGHIGLGUHXJZM[W[ZZ\\X]U]L\\IZGWFMF",
  "G]RYR] RRKRO ROMMNLOKQKWLYMZO[U[WZXYYWYQXOWNUMOM",
  "CaRWRR RLFJGHIGLGUHXJZL[N[PZQYRWSYTZV[X[ZZ\\X]U]L\\IZGXF RLBM@O?R?U@X@",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RLIMGOFRFUGXG",
  "CaRWRR RLFJGHIGLGUHXJZL[N[PZQYRWSYTZV[X[ZZ\\X]U]L\\IZGXF RM<W< RR<R?",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RMEWE RRERH",
  "FZWGTFPFMGKIJKJNKPMRPSTST[",
  "FZVNTMPMNNMOLQLSMUNVPWTWT[",
  "H[N]UO ROQWU RT[LW",
  "JZMHMFWGWE",
  "JZMHUEVH",
  16,
  25,
  "KZLIMGOFRFUGXG",
  ":j>R?PAOCPDR RC^D\\F[H\\I^ RCFDDFCHDIF ROcPaR`TaUc ROAP?R>T?UA R[^\\\\^[`\\a^ R[F\\D^C`DaF R`RaPcOePfR",
  ":jDQ>Q RH[D_ RHGDC RR_Re RRCR= R\\[`_ R\\G`C R`QfQ",
  "G]LFL[XFX[ RX[[[Ub RN>O@QASAU@V>",
  "H\\MMM[WMW[ RW[Z[Tb RNEOGQHSHUGVE",
  "H]MFM[S[VZXXYVYSXQVOSNMN RJIPI",
  "IZKMQM RNFN[S[UZVXVUUSSRNR",
  "G\\L[LFTFVGWHXJXMWOVPTQLQ RTMXS",
  "H[MMMb RMNOMSMUNVOWQWWVYUZS[O[MZ RSWW]",
  "HZM[MFXFXA",
  "JYO[OMWMWH",
  "HZM[MFXF RJQRQ",
  "JYO[OMWM RLTTT",
  "H]M[MFXF RMMSMVNXPYSY\\X_VaSbQb",
  "J\\O[OMWM ROTTTVUWVXXX[W^UaTb",
  "BbOOF[ RR[RF RRRFF R^[UO R^FRR R^[`[``",
  "F^QTJ[ RRUJM RRMR[ RZ[ST RZMRU RZ[\\[\\`",
  "I]PPTP RMGOFTFVGWHXJXLWNVOTPWQXRYTYWXYWZU[O[MZ RR\\T]U_TaRbOb",
  "K[RTTT RNNPMTMVNWPWQVSTTVUWWWXVZT[P[NZ RR\\T]U_TaRbOb",
  "G\\L[LF RX[OO RXFLR RX[Z[Z`",
  "IZNMN[ RPSV[ RVMNU RV[X[X`",
  "G\\L[LF RX[OO RXFLR RPKPS",
  "IZNMN[ RPSV[ RVMNU RRORW",
  "G\\L[LF RX[OO RXFLR RIJOJ",
  "IZN[NF RPSV[ RVMNU RKJQJ",
  "E\\X[OO RXFLR RGFLFL[",
  "HZPSV[ RVMNU RJMNMN[",
  "G]L[LF RLPXP RX[XF RX[Z[Z`",
  "H[MTVT RMMM[ RVMV[ RV[X[X`",
  "GeL[LF RLPXP RX[XFcF",
  "H`MTVT RMMM[ RV[VM^M",
  "GhL[LFXFX[ RXM^MaNcPdSd\\c_aa^b\\b",
  "HcM[MMVMV[ RVT[T]U^V_X_[^^\\a[b",
  "F^QFNGLIKKJOJRKVLXNZQ[S[VZXXYVZRZMYJWIVITJSMSRTVUXWZY[[[",
  "H\\QMPMNNMOLQLWMYNZP[T[VZWYXWXRWPUOSPRRRWSYTZV[Y[",
  "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH RR\\T]U_TaRbOb",
  "HZVZT[P[NZMYLWLQMONNPMTMVN RR\\T]U_TaRbOb",
  "JZLFXF RR[RF RR[T[T`",
  "KYMMWM RRMR[ RR[T[T`",
  15,
  "JZR[Rb RMMR[WM",
  "I[RQR[ RKFRQYF RNUVU",
  "JZR[Rb RMMR[WM RN]V]",
  "H\\KFY[ RYFK[ RX[Z[Z`",
  "IZL[WM RLMW[ RV[X[X`",
  "D]FFRF RXFX[ RLFL[Z[Z`",
  "G\\RMIM RWMW[ RNMN[Y[Y`",
  "H\\WFW[ RLFLNMPNQPRWR RW[Y[Y`",
  "J\\VMV[ RNMNROTQUVU RV[X[X`",
  "H\\WFW[ RLFLNMPNQPRWR RRNRV",
  "J\\VMV[ RNMNROTQUVU RRQRY",
  "G]L[LF RL[ RLPRPUQWSXVX[",
  "H[M[MF RV[VPUNSMPMNNMO",
  "@^WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGXIYKZOJQGQEPDOCMCK",
  "E[VZT[P[NZMXMPNNPMTMVNWPWRMTKTISHQHO",
  "@^WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGXIYKZOJQGQEPDOCMCK RR[P]O_PaRbTb",
  "E[VZT[P[NZMXMPNNPMTMVNWPWRMTKTISHQHO RR[P]O_PaRbTb",
  8,
  "BbOOF[ RR[RF RRRFF R^[UO R^FRR RN>O@QASAU@V>",
  "F^QTJ[ RRUJM RRMR[ RZ[ST RZMRU RNEOGQHSHUGVE",
  "G\\L[LF RX[OO RXFLR RX[X_WaUbSb",
  "IZNMN[ RPSV[ RVMNU RV[V_UaSbQb",
  "F\\W[WFTFQGOINLLXKZI[H[ RW[Z[Tb",
  "I[V[VMSMQNPPOXNZL[ RV[Y[Sb",
  "G]L[LF RLPXP RX[XF RX[X_WaUbSb",
  "H[MTVT RMMM[ RVMV[ RV[V_UaSbQb",
  "G]L[LF RLPXP RX[XF RX[[[Ub",
  "H[MTVT RMMM[ RVMV[ RV[Y[Sb",
  "H\\WFW[ RLFLNMPNQPRWR RW[U[U`",
  "J\\VMV[ RNMNROTQUVU RV[T[T`",
  "F^K[KFRUYFY[ RY[\\[Vb",
  "G]L[LMRXXMX[ RX[[[Ub",
  8,
  30,
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNEOGQHSHUGVE",
  "I[MUWU RK[RFY[ RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "F`JURU RRPYP RH[OF\\F RRFR[\\[",
  "D`INKMOMQNRP R[ZY[U[SZRXRPSNUMYM[N\\P\\RRSKSITHVHXIZK[O[QZRX",
  "H[MPTP RW[M[MFWF RN>O@QASAU@V>",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RNEOGQHSHUGVE",
  "F^MHNGQFSFVGXIYKZOZRYVXXVZS[Q[NZLXKVJRZP",
  33,
  "F^MHNGQFSFVGXIYKZOZRYVXXVZS[Q[NZLXKVJRZP RNBOCNDMCNBND RVBWCVDUCVBVD",
  "I[NNPMTMVNWPWXVZT[P[NZMXMVWT RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "BbOOF[ RR[RF RRRFF R^[UO R^FRR RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "F^QTJ[ RRUJM RRMR[ RZ[ST RZMRU RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "I]PPTP RMGOFTFVGWHXJXLWNVOTPWQXRYTYWXYWZU[O[MZ RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "K[RTTT RNNPMTMVNWPWQVSTTVUWWWXVZT[P[NZ RNFOGNHMGNFNH RVFWGVHUGVFVH",
  2,
  "JZMMVMOVRVTWUXVZV^U`TaRbObMa",
  "G]LFL[XFX[ RM@W@",
  "H\\MMM[WMW[ RMGWG",
  "G]LFL[XFX[ RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "H\\MMM[WMW[ RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RNFOGNHMGNFNH RVFWGVHUGVFVH",
  32,
  37,
  "G]KPYP RPFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "H[LTWT RP[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "I^ZPPP RMYNZQ[S[VZXXYVZRZOYKXIVGSFQFNGMH RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "J\\XTQT RNZP[T[VZWYXWXQWOVNTMPMNN RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "G[KFRT RYFPXNZL[K[ RM@W@",
  "JZMMR[ RWMR[P`OaMb RMGWG",
  "G[KFRT RYFPXNZL[K[ RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "JZMMR[ RWMR[P`OaMb RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "G[KFRT RYFPXNZL[K[ RQ>NA RX>UA",
  "JZMMR[ RWMR[P`OaMb RQENH RXEUH",
  "H\\WFW[ RLFLNMPNQPRWR RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "J\\VMV[ RNMNROTQUVU RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "HZM[MFXF RM[O[O`",
  "JYO[OMWM RO[Q[Q`",
  "Da\\F\\[ RIFI[O[RZTXUVUSTQROONIN RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "F^YMY[ RKMK[P[RZSXSURSPRKR RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "HZWFMFM[Q[Q_PaNbLb RJQRQ",
  "JYWMOMO[S[S_RaPbNb RLTTT",
  "H\\KFY[ RYFK[ RX[X_WaUbSb",
  "IZL[WM RLMW[ RV[V_UaSbQb",
  "H\\KFY[ RYFK[ RNPVP",
  "IZL[WM RLMW[ RNTVT",
  "G\\WFW[Q[NZLXKVKSLQNOQNWN",
  "J[VMV[Q[OZNXNUOSQRVR",
  "B_RXSZU[X[ZZ[X[M RRFRXQZO[L[IZGXFVFSGQIOLNRN",
  "E]RXSZU[V[XZYXYQ RRMRXQZO[M[KZJXJUKSMRRR",
  "IePPTP RMGOFTFVGWHXJXLWNVOTPVQWRXTXXYZ[[^[`ZaXaM",
  "KbRTTT RNNPMTMVNWPWQVSTTVUWWWXXZZ[[[]Z^X^Q",
  "I\\PPTP RMGOFTFVGWHXJXLWNVOTPVQWRXTX[Z[Z`",
  "K[RTTT RNNPMTMVNWPWQVSTTVUWWW[Y[Y`",
  "FdH[I[KZLXNLOIQGTFWFWXXZZ[][_Z`X`M",
  "IaL[NZOXPPQNSMVMVXWZY[Z[\\Z]X]Q",
  "CaH[HF RHPTP RTFTXUZW[Z[\\Z]X]M",
  "F^KTTT RKMK[ RTMTXUZW[X[ZZ[X[R",
  "F[VGTFQFNGLIKKJOJRKVLXNZQ[S[VZWYWRSR",
  "HZUNSMPMNNMOLQLWMYNZP[T[VZVUSU",
  "J_LFXF RRFRXSZU[X[ZZ[X[M",
  "K]MMWM RRMRXSZU[V[XZYXYS",
  "G[PPTP RWGUFPFNGMHLJLLMNNOPPMQLRKTKWLYMZO[U[WZ",
  35,
  "F\\W[WFTFQGOINLLXKZI[H[ RW[W_VaTbRb",
  "I[V[VMSMQNPPOXNZL[ RV[V_UaSbQb",
  "BaP[^F RD[E[GZHXJLKIMGPF^[",
  "E^[MO[ RH[JZKXLPMNOM[[",
  "E_\\FUO\\[ RJ[JFRFTGUHVJVMUOTPRQJQ",
  "F^KMKb R[MUT[[ RKNMMQMSNTOUQUWTYSZQ[M[KZ",
  "DaOQH[ RTFT[^[ R[QLQJPIOHMHJIHJGLF^F",
  "D`H[MU RRPRMKMINHPHRITKURU R[ZY[U[SZRXRPSNUMYM[N\\P\\RRT",
  "G]Z]X\\VZSWQVOV RP[NZLXKTKMLINGPFTFVGXIYMYTXXVZT[P[",
  "I\\WMWb RWZU[Q[OZNYMWMQNOONQMUMWN",
  "F^IFN[RLV[[F",
  21,
  "G\\L[LF RX[OO RXFLR RXKRG",
  "IZNMN[ RPSV[ RVMNU RWQQM",
  "FgW[WFTFQGOINLLXKZI[H[ RWM]M`NbPcSc\\b_`a]b[b",
  "IcV[VMSMQNPPOXNZL[ RVT[T]U^V_X_[^^\\a[b",
  "GhL[LF RLPXP RX[XF RXM^MaNcPdSd\\c_aa^b\\b",
  "HcMTVT RMMM[ RVMV[ RVT[T]U^V_X_[^^\\a[b",
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  "JZNXVX RM[RMW[",
  "H\\LXRX RRTWT RRMR[Y[ RYMPMK[",
  "D`[ZY[U[SZRX RINKMOMQNRPRXQZO[K[IZHXHVRUYU[T\\R\\P[NYMUMSNRP",
  "I[STVUWWWXVZT[N[NMSMUNVPVQUSSTNT RKWQW",
  17,
  "J[SMOMO[S[UZVYWVWRVOUNSM",
  "J[SMOMO[S[UZVYWVWRVOUNSM RLTRT",
  "JYOTTT RVMOMO[V[",
  "J[TTVSWQWPVNTMPMNN RRTTTVUWWWXVZT[P[NZ",
  "MWRMR[ RRbSaR`QaRbR`",
  "LYTMTWSYRZP[O[",
  31,
  "JYOMO[V[ RLVRR",
  "G]L[LMRXXMX[",
  "I\\W[WMN[NM",
  19,
  "J\\NNPMTMVNWOXQXWWYVZT[P[NZ",
  "G]YSYVXXWYUZOZMYLXKVKSLQMPOOUOWPXQYS",
  "G]XYYWYSXQWPUOOOMPLQKSKWLY",
  "G]YNK[ RYSYVXXWYUZOZMYLXKVKSLQMPOOUOWPXQYS",
  "DaINKMOMQNRPRXQZO[K[IZHXHVRT RRWSYTZV[Y[[Z\\Y]W]Q\\O[NYMVMTNSORQ",
  "G]OMNNMPNRPS RTSVRWPVNUM RPSTSVTWVWXVZT[P[NZMXMVNTPS",
  "I\\XTXQWOVNTMQMONNOMQMT",
  "H[LTLWMYNZP[S[UZVYWWWT",
  "I[N[NMTMVNWPWRVTTUNU",
  "I[RUM[ RV[VMPMNNMPMRNTPUVU",
  "I[RSMM RVMV[P[NZMXMVNTPSVS",
  "KYMMWM RRMR[",
  "H[MMMXNZP[S[UZVXVM",
  "G]KPYP RKYVYXXYVYSXQWP",
  "@]KPYP RKYVYXXYVYSXQWP REWFXEYDXEWEY REOFPEQDPEOEQ",
  "G]KKYK RWKXLYNYQXSVTKT RVTXUYWYZX\\V]K]",
  20,
  21,
  "IZLMWML[W[",
  "JZNMVMRRSRUSVUVXUZS[P[NZ",
  "H\\XNUMPMNNMOLQLSMUNVPWTXVYWZX\\X^W`VaTbObLa RRTR\\",
  "JZW[PROPPNRMTNUPTRM[",
  "JYO[OMWM",
  "JZM[RMW[",
  "H[M[MMVMV[",
  "I[N[NMTMVNWPWRVTTUNU",
  "I[RMR[ RLMMNMRNTPUTUVTWRWNXM",
  "I[V[VMSMQNPPOXNZL[",
  "JZNKVK RMNR@WN",
  "H\\LKRK RRGWG RR@RNYN RY@P@KN",
  "I[SGVHWJWKVMTNNNN@S@UAVCVDUFSGNG",
  "I[SGVHWJWKVMTNNNN@S@UAVCVDUFSGNG RKGQG",
  "J[S@O@ONSNUMVLWIWEVBUAS@",
  "JYOGTG RV@O@ONVN",
  "KZUGPG RN@U@UNNN",
  "HZUAS@P@NAMBLDLJMLNMPNTNVMVHSH",
  "H[MGVG RM@MN RV@VN",
  "MWRNR@ RUNON RU@O@",
  "LYT@TJSLRMPNON",
  "IZN@NN RPFVN RV@NH",
  "JYO@ONVN",
  "G]LNL@RKX@XN",
  "H[MNM@VNV@",
  "I\\WNW@NNN@",
  "H[PNNMMLLJLDMBNAP@S@UAVBWDWJVLUMSNPN",
  "G]O@NAMCNEPF RTFVEWCVAU@ RPFTFVGWIWKVMTNPNNMMKMINGPF",
  "I[NNN@T@VAWCWEVGTHNH",
  "I[RHWN RNNN@T@VAWCWEVGTHNH",
  "KYM@W@ RR@RN",
  "H[M@MKNMPNSNUMVKV@",
  "G]J@NNRDVNZ@",
  "KZOEQDSDUEVGVN RVMTNQNOMNKOIQHVH",
  "JYNDNKOMQNSNUM RNEPDSDUEVGUISJNJ",
  "H]WDUKTMRNPNNMMKMGNEPDRDTEVMWN",
  "H\\XMVNUNSMRK RLDODQERHRKQMONNNLMKKKJVJXIYGXEVDUDSERH",
  "KYO@ON ROMQNSNUMVKVGUESDQDOE",
  "KYU@UN RUESDQDOENGNKOMQNSNUM",
  "LYVMTNRNPMOKOGPERDSDUEVGVHOI",
  "LYOEQDSDUEVGVKUMSNRNPMOKOJVI",
  "LXPIRI RUETDPDOEOHPIOJOMPNTNUM",
  "LXRITI ROEPDTDUEUHTIUJUMTNPNOM",
  "KYUDUPTRRSOS RUESDQDOENGNKOMQNSNUM",
  "NVRDRN RRUSTRSQTRURS",
  "IZO@ON RUNQH RUDOJ",
  "G]KNKD RKEMDODQERGRN RRGSEUDVDXEYGYN",
  "KZODON ROEQDSDUEVGVPURSSRS",
  "KYQNOMNKNGOEQDSDUEVGVKUMSNQN",
  "LYOEQDSDUEVGVKUMSNQNOM",
  "KYNINGOEQDSDUEVGVI",
  "KYNINKOMQNSNUMVKVI",
  "KYOSOD ROEQDSDUEVGVKUMSNQNOM",
  "NXPDVD RR@RKSMUNVN",
  "KYUDUN RNDNKOMQNSNUM",
  "I[MFWF RMMTMVLWJWHVF",
  "G]YDYN RYMWNUNSMRKRD RRKQMONNNLMKKKD",
  "LXNDRNVD",
  "LXVNPGPEQDSDTETGNN",
  "KYSFRF RNSOQOCPAR@S@UAVCUESFUGVIVKUMSNQNOM",
  "KXRMRS RMDOERMVD",
  "KYSDQDOENGNKOMQNSNUMVKVGUESDPCOBOAP@U@",
  "I[MDLFLJMLNMPNTNVMWLXJXGWEUDSERGRS",
  "LXVDNS RNDPETRVS",
  "NVRWRa RRPQQRRSQRPRR",
  "LWPWPa RPZQXSWUW",
  "KYUWUa RNWN^O`QaSaU`",
  "LXNWRaVW",
  "KYSYRY RNfOdOVPTRSSSUTVVUXSYUZV\\V^U`SaQaO`",
  "KXR`Rf RMWOXR`VW",
  "KYOfOZPXRWSWUXVZV^U`SaQaO`",
  "I[MWLYL]M_N`PaTaV`W_X]XZWXUWSXRZRf",
  "LXVWNf RNWPXTeVf",
  "D`IMIXJZL[O[QZRX R[ZY[U[SZRXRPSNUMYM[N\\P\\RRT",
  "H[M[MF RMNOMSMUNVOWQWWVYUZS[O[MZ RIHJGLFPHRGSF",
  "I\\W[WF RWZU[Q[OZNYMWMQNOONQMUMWN RQHRGTFXHZG[F",
  "MYOMWM RR[RISGUFWF RMTNSPRTTVSWR",
  "D`I[IM RIOJNLMOMQNRPR[ RRPSNUMXMZN[P[[ RMTNSPRTTVSWR",
  "I\\NMN[ RNOONQMTMVNWPW[ RMTNSPRTTVSWR",
  "H[MMMb RMNOMSMUNVOWQWWVYUZS[O[MZ RI`J_L^P`R_S^",
  "KXP[PM RPQQORNTMVM RLTMSORSTUSVR",
  "KXM[S[ RVMTMRNQOPRP[ RLTMSORSTUSVR",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN RNTOSQRUTWSXR",
  "MYOMWM RRFRXSZU[W[ RMSNRPQTSVRWQ",
  "IZLMWML[W[ RMTNSPRTTVSWR",
  "H[M[MJNHOGQFTFVG RMNOMSMUNVOWQWWVYUZS[O[MZ",
  "H[MGVG RM@MN RV@VN",
  "JZMMVMOURUTVUWVYV^U`TaRbPbNaM_M^N\\P[V[",
  "MlOMWM RRFRXSZU[W[ R^[^F Rg[gPfNdMaM_N^O RiC]`",
  "MWR[RM RU[O[ RUMOM ROTUT",
  "MXRMRXSZU[ ROTUT",
  "H[MMMb RMNOMSMUNVOWQWWVYUZS[O[MZ RHT\\T",
  "H[MMMXNZP[S[UZVXVM RHT\\T",
  "I\\XMUMUPWRXTXWWYVZT[Q[OZNYMWMTNRPPPMMM RHU\\U",
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  "I[MUWU RK[RFY[ RR`TaUcTeRfPeOcPaR`",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RR`TaUcTeRfPeOcPaR`",
  "G\\SPVQWRXTXWWYVZT[L[LFSFUGVHWJWLVNUOSPLP RR?Q@RAS@R?RA",
  "H[M[MF RMNOMSMUNVOWQWWVYUZS[O[MZ RN?M@NAO@N?NA",
  "G\\SPVQWRXTXWWYVZT[L[LFSFUGVHWJWLVNUOSPLP RRbSaR`QaRbR`",
  "H[M[MF RMNOMSMUNVOWQWWVYUZS[O[MZ RRbSaR`QaRbR`",
  "G\\SPVQWRXTXWWYVZT[L[LFSFUGVHWJWLVNUOSPLP RWaMa",
  "H[M[MF RMNOMSMUNVOWQWWVYUZS[O[MZ RWaMa",
  "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH RR\\T]U_TaRbOb RT>QA",
  "HZVZT[P[NZMYLWLQMONNPMTMVN RR\\T]U_TaRbOb RTEQH",
  "G\\L[LFQFTGVIWKXOXRWVVXTZQ[L[ RR?Q@RAS@R?RA",
  "I\\W[WF RWZU[Q[OZNYMWMQNOONQMUMWN RV?U@VAW@V?VA",
  "G\\L[LFQFTGVIWKXOXRWVVXTZQ[L[ RRbSaR`QaRbR`",
  "I\\W[WF RWZU[Q[OZNYMWMQNOONQMUMWN RSbTaS`RaSbS`",
  "G\\L[LFQFTGVIWKXOXRWVVXTZQ[L[ RWaMa",
  "I\\W[WF RWZU[Q[OZNYMWMQNOONQMUMWN RXaNa",
  "G\\L[LFQFTGVIWKXOXRWVVXTZQ[L[ RQ\\S]T_SaQbNb",
  "I\\W[WF RWZU[Q[OZNYMWMQNOONQMUMWN RS\\U]V_UaSbPb",
  "G\\L[LFQFTGVIWKXOXRWVVXTZQ[L[ RVcR`Nc",
  "I\\W[WF RWZU[Q[OZNYMWMQNOONQMUMWN RWcS`Oc",
  "H[MPTP RW[M[MFWF RM@W@ RP9S<",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RMGWG RP>SA",
  "H[MPTP RW[M[MFWF RM@W@ RT9Q<",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RMGWG RT>QA",
  "H[MPTP RW[M[MFWF RVcR`Nc",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RVcR`Nc",
  "H[MPTP RW[M[MFWF RW`VaTbP`NaMb",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RW`VaTbP`NaMb",
  "H[MPTP RW[M[MFWF RR\\T]U_TaRbOb RN>O@QASAU@V>",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RR\\T]U_TaRbOb RNEOGQHSHUGVE",
  "HZTPMP RM[MFWF RR?Q@RAS@R?RA",
  "MYOMWM RR[RISGUFWF RT?S@TAU@T?TA",
  "F[VGTFQFNGLIKKJOJRKVLXNZQ[S[VZWYWRSR RM@W@",
  "I\\WMW^V`UaSbPbNa RWZU[Q[OZNYMWMQNOONQMUMWN RMGWG",
  "G]L[LF RLPXP RX[XF RR?Q@RAS@R?RA",
  "H[M[MF RV[VPUNSMPMNNMO RM?L@MAN@M?MA",
  "G]L[LF RLPXP RX[XF RRbSaR`QaRbR`",
  "H[M[MF RV[VPUNSMPMNNMO RRbSaR`QaRbR`",
  "G]L[LF RLPXP RX[XF RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "H[M[MF RV[VPUNSMPMNNMO RI?J@IAH@I?IA RQ?R@QAP@Q?QA",
  "G]L[LF RLPXP RX[XF RL\\N]O_NaLbIb",
  "H[M[MF RV[VPUNSMPMNNMO RM\\O]P_OaMbJb",
  "G]L[LF RLPXP RX[XF RV`UbScQcObN`",
  "H[M[MF RV[VPUNSMPMNNMO RV`UbScQcObN`",
  "MWR[RF RW`VaTbP`NaMb",
  "MWR[RM RRFQGRHSGRFRH RW`VaTbP`NaMb",
  "MWR[RF RN?O@NAM@N?NA RV?W@VAU@V?VA RT9Q<",
  "MWR[RM RNFOGNHMGNFNH RVFWGVHUGVFVH RT>QA",
  "G\\L[LF RX[OO RXFLR RT>QA",
  "IZN[NF RPSV[ RVMNU RPAMD",
  "G\\L[LF RX[OO RXFLR RRbSaR`QaRbR`",
  "IZN[NF RPSV[ RVMNU RRbSaR`QaRbR`",
  "G\\L[LF RX[OO RXFLR RWaMa",
  "IZN[NF RPSV[ RVMNU RWaMa",
  "HYW[M[MF RRbSaR`QaRbR`",
  "MXU[SZRXRF RSbTaS`RaSbS`",
  "HYW[M[MF RH@R@ RRbSaR`QaRbR`",
  "MXU[SZRXRF RM@W@ RSbTaS`RaSbS`",
  "HYW[M[MF RWaMa",
  "MXU[SZRXRF RXaNa",
  "HYW[M[MF RVcR`Nc",
  "MXU[SZRXRF RWcS`Oc",
  "F^K[KFRUYFY[ RT>QA",
  "D`I[IM RIOJNLMOMQNRPR[ RRPSNUMXMZN[P[[ RTEQH",
  "F^K[KFRUYFY[ RR?Q@RAS@R?RA",
  "D`I[IM RIOJNLMOMQNRPR[ RRPSNUMXMZN[P[[ RRFQGRHSGRFRH",
  "F^K[KFRUYFY[ RRbSaR`QaRbR`",
  "D`I[IM RIOJNLMOMQNRPR[ RRPSNUMXMZN[P[[ RRbSaR`QaRbR`",
  "G]L[LFX[XF RR?Q@RAS@R?RA",
  "I\\NMN[ RNOONQMTMVNWPW[ RRFQGRHSGRFRH",
  "G]L[LFX[XF RRbSaR`QaRbR`",
  "I\\NMN[ RNOONQMTMVNWPW[ RRbSaR`QaRbR`",
  "G]L[LFX[XF RWaMa",
  "I\\NMN[ RNOONQMTMVNWPW[ RWaMa",
  "G]L[LFX[XF RVcR`Nc",
  "I\\NMN[ RNOONQMTMVNWPW[ RVcR`Nc",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RMAN@P?TAV@W? RT9Q<",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RMHNGPFTHVGWF RT>QA",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RMAN@P?TAV@W? RN:O;N<M;N:N< RV:W;V<U;V:V<",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RMHNGPFTHVGWF RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RM@W@ RP9S<",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RMGWG RP>SA",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RM@W@ RT9Q<",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RMGWG RT>QA",
  "G\\L[LFTFVGWHXJXMWOVPTQLQ RT>QA",
  "H[MMMb RMNOMSMUNVOWQWWVYUZS[O[MZ RTEQH",
  "G\\L[LFTFVGWHXJXMWOVPTQLQ RR?Q@RAS@R?RA",
  "H[MMMb RMNOMSMUNVOWQWWVYUZS[O[MZ RRFQGRHSGRFRH",
  "G\\X[QQ RL[LFTFVGWHXJXMWOVPTQLQ RR?Q@RAS@R?RA",
  "KXP[PM RPQQORNTMVM RSFRGSHTGSFSH",
  "G\\X[QQ RL[LFTFVGWHXJXMWOVPTQLQ RRbSaR`QaRbR`",
  "KXP[PM RPQQORNTMVM RPbQaP`OaPbP`",
  "G\\X[QQ RL[LFTFVGWHXJXMWOVPTQLQ RM@W@ RRbSaR`QaRbR`",
  "KXP[PM RPQQORNTMVM RNGXG RPbQaP`OaPbP`",
  "G\\X[QQ RL[LFTFVGWHXJXMWOVPTQLQ RWaMa",
  "KXP[PM RPQQORNTMVM RUaKa",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG RR?Q@RAS@R?RA",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN RRFQGRHSGRFRH",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG RRbSaR`QaRbR`",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN RRbSaR`QaRbR`",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG RU>RA RM>N?M@L?M>M@",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN RUERH RMENFMGLFMEMG",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG RN>RAV> RR:Q;R<S;R:R<",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN RNERHVE RR?Q@RAS@R?RA",
  "H\\LZO[T[VZWYXWXUWSVRTQPPNOMNLLLJMHNGPFUFXG RR?Q@RAS@R?RA RRbSaR`QaRbR`",
  "J[NZP[T[VZWXWWVUTTQTOSNQNPONQMTMVN RRFQGRHSGRFRH RRbSaR`QaRbR`",
  "JZLFXF RR[RF RR?Q@RAS@R?RA",
  "MYOMWM RRFRXSZU[W[ RR?Q@RAS@R?RA",
  "JZLFXF RR[RF RRbSaR`QaRbR`",
  "MYOMWM RRFRXSZU[W[ RTbUaT`SaTbT`",
  "JZLFXF RR[RF RWaMa",
  "MYOMWM RRFRXSZU[W[ RYaOa",
  "JZLFXF RR[RF RVcR`Nc",
  "MYOMWM RRFRXSZU[W[ RXcT`Pc",
  "G]LFLWMYNZP[T[VZWYXWXF RVbUaV`WaVbV` RNbMaN`OaNbN`",
  "H[VMV[ RMMMXNZP[S[UZVY RVbUaV`WaVbV` RNbMaN`OaNbN`",
  "G]LFLWMYNZP[T[VZWYXWXF RW`VaTbP`NaMb",
  "H[VMV[ RMMMXNZP[S[UZVY RW`VaTbP`NaMb",
  "G]LFLWMYNZP[T[VZWYXWXF RVcR`Nc",
  "H[VMV[ RMMMXNZP[S[UZVY RVcR`Nc",
  "G]LFLWMYNZP[T[VZWYXWXF RMAN@P?TAV@W? RT9Q<",
  "H[VMV[ RMMMXNZP[S[UZVY RMHNGPFTHVGWF RT>QA",
  "G]LFLWMYNZP[T[VZWYXWXF RM@W@ RN:O;N<M;N:N< RV:W;V<U;V:V<",
  "H[VMV[ RMMMXNZP[S[UZVY RMGWG RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "I[KFR[YF RMAN@P?TAV@W?",
  "JZMMR[WM RMHNGPFTHVGWF",
  "I[KFR[YF RRbSaR`QaRbR`",
  "JZMMR[WM RRbSaR`QaRbR`",
  "F^IFN[RLV[[F RP>SA",
  "G]JMN[RQV[ZM RPESH",
  "F^IFN[RLV[[F RT>QA",
  "G]JMN[RQV[ZM RTEQH",
  "F^IFN[RLV[[F RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "G]JMN[RQV[ZM RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "F^IFN[RLV[[F RR?Q@RAS@R?RA",
  "G]JMN[RQV[ZM RRFQGRHSGRFRH",
  "F^IFN[RLV[[F RRbSaR`QaRbR`",
  "G]JMN[RQV[ZM RRbSaR`QaRbR`",
  "H\\KFY[ RYFK[ RR?Q@RAS@R?RA",
  "IZL[WM RLMW[ RRFQGRHSGRFRH",
  "H\\KFY[ RYFK[ RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "IZL[WM RLMW[ RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "I[RQR[ RKFRQYF RR?Q@RAS@R?RA",
  "JZMMR[ RWMR[P`OaMb RRFQGRHSGRFRH",
  "H\\KFYFK[Y[ RNAR>VA",
  "IZLMWML[W[ RNHREVH",
  "H\\KFYFK[Y[ RRbSaR`QaRbR`",
  "IZLMWML[W[ RRbSaR`QaRbR`",
  "H\\KFYFK[Y[ RWaMa",
  "IZLMWML[W[ RWaMa",
  "H[M[MF RV[VPUNSMPMNNMO RWaMa",
  "MYOMWM RRFRXSZU[W[ RN?O@NAM@N?NA RV?W@VAU@V?VA",
  "G]JMN[RQV[ZM RRHPGOEPCRBTCUETGRH",
  "JZMMR[ RWMR[P`OaMb RRHPGOEPCRBTCUETGRH",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RWJYIZGYEWD",
  "MYR[RISGUFWF RT?S@TAU@T?TA",
  "MYR[RISGUFWF ROSUO",
  "MYR[RISGUFWF ROLUL",
  "E^J[JLKIMGPFZFSNVNXOYPZRZWYYXZV[R[PZOY",
  "H[SMPMNNMOLQLWMYNZP[S[UZVYWWWQVOUNSMPLNKMINGPFTFVG",
  "I[MUWU RK[RFY[ RRbSaR`QaRbR`",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RRbSaR`QaRbR`",
  "I[MUWU RK[RFY[ RRAT?U=T;R:P:",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RRHTFUDTBRAPA",
  "I[MUWU RK[RFY[ RU>X; RNAR>VA",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RUEXB RNHREVH",
  "I[MUWU RK[RFY[ RO>L; RNAR>VA",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR ROELB RNHREVH",
  "I[MUWU RK[RFY[ RNAR>VA RXAZ?[=Z;X:V:",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNHREVH RXHZF[DZBXAVA",
  "I[MUWU RK[RFY[ RNAR>VA RM<N;P:T<V;W:",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNHREVH RMAN@P?TAV@W?",
  "I[MUWU RK[RFY[ RNAR>VA RRbSaR`QaRbR`",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNHREVH RRbSaR`QaRbR`",
  "I[MUWU RK[RFY[ RN>O@QASAU@V> RT9Q<",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNEOGQHSHUGVE RT>QA",
  "I[MUWU RK[RFY[ RN>O@QASAU@V> RP9S<",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNEOGQHSHUGVE RP>SA",
  "I[MUWU RK[RFY[ RN>O@QASAU@V> RP>R<S:R8P7N7",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNEOGQHSHUGVE RPERCSAR?P>N>",
  "I[MUWU RK[RFY[ RN>O@QASAU@V> RM<N;P:T<V;W:",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNEOGQHSHUGVE RMAN@P?TAV@W?",
  "I[MUWU RK[RFY[ RN>O@QASAU@V> RRbSaR`QaRbR`",
  "I\\W[WPVNTMPMNN RWZU[P[NZMXMVNTPSUSWR RNEOGQHSHUGVE RRbSaR`QaRbR`",
  "H[MPTP RW[M[MFWF RRbSaR`QaRbR`",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RRbSaR`QaRbR`",
  "H[MPTP RW[M[MFWF RRAT?U=T;R:P:",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RRHTFUDTBRAPA",
  "H[MPTP RW[M[MFWF RMAN@P?TAV@W?",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RMHNGPFTHVGWF",
  "H[MPTP RW[M[MFWF RU>X; RNAR>VA",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RUEXB RNHREVH",
  "H[MPTP RW[M[MFWF RO>L; RNAR>VA",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT ROELB RNHREVH",
  "H[MPTP RW[M[MFWF RNAR>VA RXAZ?[=Z;X:V:",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RNHREVH RXHZF[DZBXAVA",
  "H[MPTP RW[M[MFWF RNAR>VA RM<N;P:T<V;W:",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RNHREVH RMAN@P?TAV@W?",
  "H[MPTP RW[M[MFWF RNAR>VA RRbSaR`QaRbR`",
  "I[VZT[P[NZMXMPNNPMTMVNWPWRMT RNHREVH RRbSaR`QaRbR`",
  "MWR[RF RRAT?U=T;R:P:",
  "MWR[RM RRHTFUDTBRAPA",
  "MWR[RF RRbSaR`QaRbR`",
  "MWR[RM RRFQGRHSGRFRH RRbSaR`QaRbR`",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RRbSaR`QaRbR`",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RRbSaR`QaRbR`",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RRAT?U=T;R:P:",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RRHTFUDTBRAPA",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RU>X; RNAR>VA",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RUEXB RNHREVH",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RO>L; RNAR>VA",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ ROELB RNHREVH",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RNAR>VA RXAZ?[=Z;X:V:",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RNHREVH RXHZF[DZBXAVA",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RNAR>VA RM<N;P:T<V;W:",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RNHREVH RMAN@P?TAV@W?",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RNAR>VA RRbSaR`QaRbR`",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RNHREVH RRbSaR`QaRbR`",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RVGXFYDXBWA RT>QA",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RUNWMXKWIVH RTEQH",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RVGXFYDXBWA RP>SA",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RUNWMXKWIVH RPESH",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RVGXFYDXBWA RRAT?U=T;R:P:",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RUNWMXKWIVH RRHTFUDTBRAPA",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RVGXFYDXBWA RWAVBTCPANBMC",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RUNWMXKWIVH RWHVITJPHNIMJ",
  "G]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RVGXFYDXBWA RRbSaR`QaRbR`",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RUNWMXKWIVH RRbSaR`QaRbR`",
  "G]LFLWMYNZP[T[VZWYXWXF RRbSaR`QaRbR`",
  "H[VMV[ RMMMXNZP[S[UZVY RRbSaR`QaRbR`",
  "G]LFLWMYNZP[T[VZWYXWXF RRAT?U=T;R:P:",
  "H[VMV[ RMMMXNZP[S[UZVY RRHTFUDTBRAPA",
  "G]LFLWMYNZP[T[VZWYXWXF RXFZE[CZAY@ RT>QA",
  "H[VMV[ RMMMXNZP[S[UZVY RVMXLYJXHWG RTEQH",
  "G]LFLWMYNZP[T[VZWYXWXF RXFZE[CZAY@ RP>SA",
  "H[VMV[ RMMMXNZP[S[UZVY RVMXLYJXHWG RPESH",
  "G]LFLWMYNZP[T[VZWYXWXF RXFZE[CZAY@ RRAT?U=T;R:P:",
  "H[VMV[ RMMMXNZP[S[UZVY RVMXLYJXHWG RRHTFUDTBRAPA",
  "G]LFLWMYNZP[T[VZWYXWXF RXFZE[CZAY@ RWAVBTCPANBMC",
  "H[VMV[ RMMMXNZP[S[UZVY RVMXLYJXHWG RWHVITJPHNIMJ",
  "G]LFLWMYNZP[T[VZWYXWXF RXFZE[CZAY@ RRbSaR`QaRbR`",
  "H[VMV[ RMMMXNZP[S[UZVY RVMXLYJXHWG RRbSaR`QaRbR`",
  "I[RQR[ RKFRQYF RP>SA",
  "JZMMR[ RWMR[P`OaMb RPESH",
  "I[RQR[ RKFRQYF RRbSaR`QaRbR`",
  "JZMMR[ RWMR[P`OaMb RVbWaV`UaVbV`",
  "I[RQR[ RKFRQYF RRAT?U=T;R:P:",
  "JZMMR[ RWMR[P`OaMb RRHTFUDTBRAPA",
  "I[RQR[ RKFRQYF RMAN@P?TAV@W?",
  "JZMMR[ RWMR[P`OaMb RMHNGPFTHVGWF",
  "E\\PFP[ RJFJ[Z[",
  "J[MMWM ROFOXPZR[ RX[VZUXUF",
  "G]QFOGMJLMLWMYNZP[T[VZXXYVYTXPVMUL",
  "H[QMONNOMQMWNYOZQ[S[UZVYWWWUVSURSQ",
  "G[KFRT RYFRTPXOZM[KZJXKVMUOVPX",
  "JZMMR[ RWMR[Q_PaNbLaK_L]N\\P]Q_",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RQHRHSGSE",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RQEQGRHSH",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RTEWH RMHNHOGOE",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RTEWH RMEMGNHOH",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RXEUH RMHNHOGOE",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RXEUH RMEMGNHOH",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RQHRHSGSE RMAN@P?TAV@W?",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RQEQGRHSH RMAN@P?TAV@W?",
  "G[MUWU RK[RFY[ RJHKHLGLE",
  "G[MUWU RK[RFY[ RJEJGKHLH",
  "?[MUWU RK[RFY[ RIELH RBHCHDGDE",
  "?[MUWU RK[RFY[ RIELH RBEBGCHDH",
  "?[MUWU RK[RFY[ RMEJH RBHCHDGDE",
  "?[MUWU RK[RFY[ RMEJH RBEBGCHDH",
  "D[MUWU RK[RFY[ RFAG@I?MAO@P? RJHKHLGLE",
  "D[MUWU RK[RFY[ RFAG@I?MAO@P? RJEJGKHLH",
  "IZPTNUMWMXNZP[T[VZ RRTPTNSMQMPNNPMTMVN RQHRHSGSE",
  "IZPTNUMWMXNZP[T[VZ RRTPTNSMQMPNNPMTMVN RQEQGRHSH",
  "IZPTNUMWMXNZP[T[VZ RRTPTNSMQMPNNPMTMVN RTEWH RMHNHOGOE",
  "IZPTNUMWMXNZP[T[VZ RRTPTNSMQMPNNPMTMVN RTEWH RMEMGNHOH",
  "IZPTNUMWMXNZP[T[VZ RRTPTNSMQMPNNPMTMVN RXEUH RMHNHOGOE",
  "IZPTNUMWMXNZP[T[VZ RRTPTNSMQMPNNPMTMVN RXEUH RMEMGNHOH",
  23,
  23,
  "B[MPTP RW[M[MFWF REHFHGGGE",
  "B[MPTP RW[M[MFWF REEEGFHGH",
  ":[MPTP RW[M[MFWF RDEGH R=H>H?G?E",
  ":[MPTP RW[M[MFWF RDEGH R=E=G>H?H",
  ":[MPTP RW[M[MFWF RHEEH R=H>H?G?E",
  ":[MPTP RW[M[MFWF RHEEH R=E=G>H?H",
  23,
  23,
  "I\\NMN[ RNOONQMTMVNWPWb RQHRHSGSE",
  "I\\NMN[ RNOONQMTMVNWPWb RQEQGRHSH",
  "I\\NMN[ RNOONQMTMVNWPWb RTEWH RMHNHOGOE",
  "I\\NMN[ RNOONQMTMVNWPWb RTEWH RMEMGNHOH",
  "I\\NMN[ RNOONQMTMVNWPWb RXEUH RMHNHOGOE",
  "I\\NMN[ RNOONQMTMVNWPWb RXEUH RMEMGNHOH",
  "I\\NMN[ RNOONQMTMVNWPWb RQHRHSGSE RMAN@P?TAV@W?",
  "I\\NMN[ RNOONQMTMVNWPWb RQEQGRHSH RMAN@P?TAV@W?",
  "A]L[LF RLPXP RX[XF RDHEHFGFE",
  "A]L[LF RLPXP RX[XF RDEDGEHFH",
  "9]L[LF RLPXP RX[XF RCEFH R<H=H>G>E",
  "9]L[LF RLPXP RX[XF RCEFH R<E<G=H>H",
  "9]L[LF RLPXP RX[XF RGEDH R<H=H>G>E",
  "9]L[LF RLPXP RX[XF RGEDH R<E<G=H>H",
  ">]L[LF RLPXP RX[XF R@AA@C?GAI@J? RDHEHFGFE",
  ">]L[LF RLPXP RX[XF R@AA@C?GAI@J? RDEDGEHFH",
  "MXRMRXSZU[ RQHRHSGSE",
  "MXRMRXSZU[ RQEQGRHSH",
  "MXRMRXSZU[ RTEWH RMHNHOGOE",
  "MXRMRXSZU[ RTEWH RMEMGNHOH",
  "MXRMRXSZU[ RXEUH RMHNHOGOE",
  "MXRMRXSZU[ RXEUH RMEMGNHOH",
  "MXRMRXSZU[ RQHRHSGSE RMAN@P?TAV@W?",
  "MXRMRXSZU[ RQEQGRHSH RMAN@P?TAV@W?",
  "GWR[RF RJHKHLGLE",
  "GWR[RF RJEJGKHLH",
  "?WR[RF RIELH RBHCHDGDE",
  "?WR[RF RIELH RBEBGCHDH",
  "?WR[RF RMEJH RBHCHDGDE",
  "?WR[RF RMEJH RBEBGCHDH",
  "DWR[RF RFAG@I?MAO@P? RJHKHLGLE",
  "DWR[RF RFAG@I?MAO@P? RJEJGKHLH",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RQHRHSGSE",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RQEQGRHSH",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RTEWH RMHNHOGOE",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RTEWH RMEMGNHOH",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RXEUH RMHNHOGOE",
  "H[P[NZMYLWLQMONNPMSMUNVOWQWWVYUZS[P[ RXEUH RMEMGNHOH",
  23,
  23,
  "B]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF REHFHGGGE",
  "B]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF REEEGFHGH",
  ":]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RDEGH R=H>H?G?E",
  ":]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RDEGH R=E=G>H?H",
  ":]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RHEEH R=H>H?G?E",
  ":]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RHEEH R=E=G>H?H",
  23,
  23,
  "H[MMMXNZP[S[UZVYWWWPVNUM RQHRHSGSE",
  "H[MMMXNZP[S[UZVYWWWPVNUM RQEQGRHSH",
  "H[MMMXNZP[S[UZVYWWWPVNUM RTEWH RMHNHOGOE",
  "H[MMMXNZP[S[UZVYWWWPVNUM RTEWH RMEMGNHOH",
  "H[MMMXNZP[S[UZVYWWWPVNUM RXEUH RMHNHOGOE",
  "H[MMMXNZP[S[UZVYWWWPVNUM RXEUH RMEMGNHOH",
  "H[MMMXNZP[S[UZVYWWWPVNUM RQHRHSGSE RMAN@P?TAV@W?",
  "H[MMMXNZP[S[UZVYWWWPVNUM RQEQGRHSH RMAN@P?TAV@W?",
  23,
  "@[RQR[ RKFRQYF RCECGDHEH",
  23,
  "8[RQR[ RKFRQYF RBEEH R;E;G<H=H",
  23,
  "8[RQR[ RKFRQYF RFECH R;E;G<H=H",
  23,
  "=[RQR[ RKFRQYF R?A@@B?FAH@I? RCECGDHEH",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RQHRHSGSE",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RQEQGRHSH",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RTEWH RMHNHOGOE",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RTEWH RMEMGNHOH",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RXEUH RMHNHOGOE",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RXEUH RMEMGNHOH",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RQHRHSGSE RMAN@P?TAV@W?",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RQEQGRHSH RMAN@P?TAV@W?",
  "@^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RCHDHEGEE",
  "@^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RCECGDHEH",
  "8^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RBEEH R;H<H=G=E",
  "8^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RBEEH R;E;G<H=H",
  "8^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RFECH R;H<H=G=E",
  "8^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RFECH R;E;G<H=H",
  "=^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ R?A@@B?FAH@I? RCHDHEGEE",
  "=^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ R?A@@B?FAH@I? RCECGDHEH",
  39,
  39,
  40,
  40,
  41,
  41,
  42,
  42,
  29,
  29,
  44,
  44,
  45,
  45,
  23,
  23,
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RQHRHSGSE RR`RcSdTd",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RQEQGRHSH RR`RcSdTd",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RTEWH RMHNHOGOE RR`RcSdTd",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RTEWH RMEMGNHOH RR`RcSdTd",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RXEUH RMHNHOGOE RR`RcSdTd",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RXEUH RMEMGNHOH RR`RcSdTd",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RQHRHSGSE RMAN@P?TAV@W? RR`RcSdTd",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RQEQGRHSH RMAN@P?TAV@W? RR`RcSdTd",
  "G[MUWU RK[RFY[ RJHKHLGLE RR`RcSdTd",
  "G[MUWU RK[RFY[ RJEJGKHLH RR`RcSdTd",
  "?[MUWU RK[RFY[ RIELH RBHCHDGDE RR`RcSdTd",
  "?[MUWU RK[RFY[ RIELH RBEBGCHDH RR`RcSdTd",
  "?[MUWU RK[RFY[ RMEJH RBHCHDGDE RR`RcSdTd",
  "?[MUWU RK[RFY[ RMEJH RBEBGCHDH RR`RcSdTd",
  "D[MUWU RK[RFY[ RFAG@I?MAO@P? RJHKHLGLE RR`RcSdTd",
  "D[MUWU RK[RFY[ RFAG@I?MAO@P? RJEJGKHLH RR`RcSdTd",
  "I\\NMN[ RNOONQMTMVNWPWb RQHRHSGSE RN`NcOdPd",
  "I\\NMN[ RNOONQMTMVNWPWb RQEQGRHSH RN`NcOdPd",
  "I\\NMN[ RNOONQMTMVNWPWb RTEWH RMHNHOGOE RN`NcOdPd",
  "I\\NMN[ RNOONQMTMVNWPWb RTEWH RMEMGNHOH RN`NcOdPd",
  "I\\NMN[ RNOONQMTMVNWPWb RXEUH RMHNHOGOE RN`NcOdPd",
  "I\\NMN[ RNOONQMTMVNWPWb RXEUH RMEMGNHOH RN`NcOdPd",
  "I\\NMN[ RNOONQMTMVNWPWb RQHRHSGSE RMAN@P?TAV@W? RN`NcOdPd",
  "I\\NMN[ RNOONQMTMVNWPWb RQEQGRHSH RMAN@P?TAV@W? RN`NcOdPd",
  "N]L[LF RLPXP RX[XF RR`RcSdTd",
  "A]L[LF RLPXP RX[XF RDEDGEHFH RR`RcSdTd",
  "9]L[LF RLPXP RX[XF RCEFH R<H=H>G>E RR`RcSdTd",
  "9]L[LF RLPXP RX[XF RCEFH R<E<G=H>H RR`RcSdTd",
  "9]L[LF RLPXP RX[XF RGEDH R<H=H>G>E RR`RcSdTd",
  "9]L[LF RLPXP RX[XF RGEDH R<E<G=H>H RR`RcSdTd",
  ">]L[LF RLPXP RX[XF R@AA@C?GAI@J? RDHEHFGFE RR`RcSdTd",
  ">]L[LF RLPXP RX[XF R@AA@C?GAI@J? RDEDGEHFH RR`RcSdTd",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RQHRHSGSE RR`RcSdTd",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RQEQGRHSH RR`RcSdTd",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RTEWH RMHNHOGOE RR`RcSdTd",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RTEWH RMEMGNHOH RR`RcSdTd",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RXEUH RMHNHOGOE RR`RcSdTd",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RXEUH RMEMGNHOH RR`RcSdTd",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RQHRHSGSE RMAN@P?TAV@W? RR`RcSdTd",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RQEQGRHSH RMAN@P?TAV@W? RR`RcSdTd",
  "@^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RCHDHEGEE RR`RcSdTd",
  "@^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RCECGDHEH RR`RcSdTd",
  "8^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RBEEH R;H<H=G=E RR`RcSdTd",
  "8^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RBEEH R;E;G<H=H RR`RcSdTd",
  "8^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RFECH R;H<H=G=E RR`RcSdTd",
  "8^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RFECH R;E;G<H=H RR`RcSdTd",
  "=^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ R?A@@B?FAH@I? RCHDHEGEE RR`RcSdTd",
  "=^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ R?A@@B?FAH@I? RCECGDHEH RR`RcSdTd",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RNEOGQHSHUGVE",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RMGWG",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RPESH RR`RcSdTd",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RR`RcSdTd",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RTEQH RR`RcSdTd",
  23,
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RMHNGPFTHVGWF",
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RMHNGPFTHVGWF RR`RcSdTd",
  30,
  "I[MUWU RK[RFY[ RM@W@",
  "G[MUWU RK[RFY[ RIELH",
  "G[MUWU RK[RFY[ RMEJH",
  "I[MUWU RK[RFY[ RR`RcSdTd",
  "NVQHRHSGSE",
  "NVR`RcSdTd",
  "NVQHRHSGSE",
  "KZMHNGPFTHVGWF",
  "LXMCNBPATCVBWA RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "I\\NMN[ RNOONQMTMVNWPWb RPESH RN`NcOdPd",
  "I\\NMN[ RNOONQMTMVNWPWb RN`NcOdPd",
  "I\\NMN[ RNOONQMTMVNWPWb RTEQH RN`NcOdPd",
  23,
  "I\\NMN[ RNOONQMTMVNWPWb RMHNGPFTHVGWF",
  "I\\NMN[ RNOONQMTMVNWPWb RMHNGPFTHVGWF RN`NcOdPd",
  "B[MPTP RW[M[MFWF RDEGH",
  "B[MPTP RW[M[MFWF RHEEH",
  "A]L[LF RLPXP RX[XF RCEFH",
  "A]L[LF RLPXP RX[XF RGEDH",
  "G]L[LF RLPXP RX[XF RR`RcSdTd",
  "JZTEWH RMHNHOGOE",
  "JZXEUH RMHNHOGOE",
  "NVQHRHSGSE RMAN@P?TAV@W?",
  "MXRMRXSZU[ RNEOGQHSHUGVE",
  "MXRMRXSZU[ RMGWG",
  "MXRMRXSZU[ RNFOGNHMGNFNH RVFWGVHUGVFVH RP>SA",
  "MXRMRXSZU[ RNFOGNHMGNFNH RVFWGVHUGVFVH RT>QA",
  23,
  23,
  "MXRMRXSZU[ RMHNGPFTHVGWF",
  "MXRMRXSZU[ RMCNBPATCVBWA RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "MWR[RF RN>O@QASAU@V>",
  "MWR[RF RM@W@",
  "GWR[RF RIELH",
  "GWR[RF RMEJH",
  23,
  "JZTEWH RMEMGNHOH",
  "JZXEUH RMEMGNHOH",
  "NVQEQGRHSH RMAN@P?TAV@W?",
  "H[MMMXNZP[S[UZVYWWWPVNUM RNEOGQHSHUGVE",
  "H[MMMXNZP[S[UZVYWWWPVNUM RMGWG",
  "H[MMMXNZP[S[UZVYWWWPVNUM RNFOGNHMGNFNH RVFWGVHUGVFVH RP>SA",
  "H[MMMXNZP[S[UZVYWWWPVNUM RNFOGNHMGNFNH RVFWGVHUGVFVH RT>QA",
  "H\\MbMQNOONQMTMVNWOXQXWWYVZT[Q[OZMX RQHRHSGSE",
  "H\\MbMQNOONQMTMVNWOXQXWWYVZT[Q[OZMX RQEQGRHSH",
  "H[MMMXNZP[S[UZVYWWWPVNUM RMHNGPFTHVGWF",
  "H[MMMXNZP[S[UZVYWWWPVNUM RMCNBPATCVBWA RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "I[RQR[ RKFRQYF RN>O@QASAU@V>",
  "I[RQR[ RKFRQYF RM@W@",
  "@[RQR[ RKFRQYF RBEEH",
  "@[RQR[ RKFRQYF RFECH",
  "A\\L[LFTFVGWHXJXMWOVPTQLQ RDEDGEHFH",
  "LXNFOGNHMGNFNH RVFWGVHUGVFVH RP>SA",
  "LXNFOGNHMGNFNH RVFWGVHUGVFVH RT>QA",
  16,
  23,
  23,
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RPESH RR`RcSdTd",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RR`RcSdTd",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RTEQH RR`RcSdTd",
  23,
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RMHNGPFTHVGWF",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RMHNGPFTHVGWF RR`RcSdTd",
  "B]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RDEGH",
  "B]PFTFVGXIYMYTXXVZT[P[NZLXKTKMLINGPF RHEEH",
  "@^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RBEEH",
  "@^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RFECH",
  "F^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[ RR`RcSdTd",
  25,
  "NVQEQGRHSH",
  23,
  "F^",
  "LX",
  "F^",
  "LX",
  "NV",
  "OU",
  "PT",
  "H\\",
  "MW",
  "PT",
  "QS",
  24,
  24,
  24,
  24,
  24,
  46,
  46,
  "H\\JRZR",
  "LXVTNT",
  "F^IT[T",
  "F^IT[T",
  "H\\ODOb RUDUb",
  "JZJbZb RJ]Z]",
  "MWQGQFRDSC",
  "MWSFSGRIQJ",
  "MWSZS[R]Q^",
  "MWQFQGRISJ",
  "JZUGUFVDWC RMGMFNDOC",
  "JZOFOGNIMJ RWFWGVIUJ",
  "JZOZO[N]M^ RWZW[V]U^",
  "JZUFUGVIWJ RMFMGNIOJ",
  "I[MMWM RRFRb",
  "I[M[W[ RMMWM RRFRb",
  "E_PQPU RQUQQ RRPRV RSUSQ RTQTU RPTRVTT RPRRPTR RPQRPTQUSTURVPUOSPQ",
  "E_PPPV RQQQU RRQRU RSSUS RSRST ROPUSOV RVSOWOOVS",
  "MWRYSZR[QZRYR[",
  "MaRYSZR[QZRYR[ R\\Y]Z\\[[Z\\Y\\[",
  "MkRYSZR[QZRYR[ R\\Y]Z\\[[Z\\Y\\[ RfYgZf[eZfYf[",
  26,
  24,
  24,
  24,
  24,
  24,
  24,
  24,
  24,
  "FjJ[ZF RMFOGPIOKMLKKJIKGMF RcUeVfXeZc[aZ`XaVcU RYZZXYVWUUVTXUZW[YZ",
  "FvJ[ZF RMFOGPIOKMLKKJIKGMF RcUeVfXeZc[aZ`XaVcU RoUqVrXqZo[mZlXmVoU RYZZXYVWUUVTXUZW[YZ",
  "MWTFQL",
  "JZQFNL RWFTL",
  "G]NFKL RTFQL RZFWL",
  "MWPFSL",
  "JZSFVL RMFPL",
  "G]VFYL RPFSL RJFML",
  "LXVcR`Nc",
  "KYUMOSUY",
  "KYOMUSOY",
  "E_LMXY RXMLY RKRLSKTJSKRKT RRYSZR[QZRYR[ RRKSLRMQLRKRM RYRZSYTXSYRYT",
  "MaRYSZR[QZRYR[ RRSQGRFSGRSRF R\\Y]Z\\[[Z\\Y\\[ R\\S[G\\F]G\\S\\F",
  "I[QFQS RQYRZQ[PZQYQ[ RQYRZQ[PZQYQ[ RMGOFTFVGWIWKVMUNSORPQRQS RMGOFTFVGWIWKVMUNSORPQRQS",
  "E_JGZG",
  "OUb`aa^c\\dYeTfPfKeHdFcCaB`",
  "OUBFCEFCHBKAP@T@YA\\B^CaEbF",
  "E_N_VW RV_R[",
  "CaKRKW RRFRK RYRYW RFUKWPU RH[KWN[ RMIRKWI ROORKUO RTUYW^U RV[YW\\[",
  46,
  1,
  "KYQSVS RVbQbQDVD",
  "KYSSNS RNbSbSDND",
  "ImQYRZQ[PZQYQ[ RMGOFTFVGWIWKVMUNSORPQRQS RcYdZc[bZcYc[ R_GaFfFhGiIiKhMgNeOdPcRcS",
  "IeQYRZQ[PZQYQ[ RMGOFTFVGWIWKVMUNSORPQRQS R`YaZ`[_Z`Y`[ R`S_G`FaG`S`F",
  "MiRYSZR[QZRYR[ RRSQGRFSGRSRF R_Y`Z_[^Z_Y_[ R[G]FbFdGeIeKdMcNaO`P_R_S",
  "KYNMVMPb",
  "G^NMN[ RUMUXVZX[ RJMWMYNZP",
  "H\\NQNU RWPWV RPVPPOQOUPV RQPPPNQMSNUPVQVQP",
  "H\\VQVU RMPMV RTVTPUQUUTV RSPTPVQWSVUTVSVSP",
  "JZR[RV RWXRVMX RURRVOR",
  "MWQZQ[R]S^ RRNQORPSORNRP",
  "OUBFCEFCHBKAP@T@YA\\B^CaEbF Rb`aa^c\\dYeTfPfKeHdFcCaB`",
  "JZRFRK RMIRKWI ROORKUO RRFRK RWIRKMI RUORKOO",
  "JZM^WB RNFOGNHMGNFNH RVYWZV[UZVYV[",
  "E_JSKRNQQRSTVUYTZS",
  ">fB^B]C[EZOZQYRWSYUZ_Za[b]b^",
  "E_JSZS RR[RK RLMXY RXMLY",
  "E_LRMSLTKSLRLT RXYYZX[WZXYX[ RXKYLXMWLXKXM",
  "D`KFHL RQFNL RWFTL R]FZL",
  "E_KRLSKTJSKRKT RRYSZR[QZRYR[ RRKSLRMQLRKRM RYRZSYTXSYRYT",
  "E_LXMYLZKYLXLZ RLLMMLNKMLLLN RRRSSRTQSRRRT RXXYYXZWYXXXZ RXLYMXNWMXLXN",
  "MWRYSZR[QZRYR[ RRNSORPQORNRP",
  "E_KRLSKTJSKRKT RRYSZR[QZRYR[ RRKSLRMQLRKRM RYRZSYTXSYRYT",
  "E_JSZS RR[RK RLXMYLZKYLXLZ RLLMMLNKMLLLN RXXYYXZWYXXXZ RXLYMXNWMXLXN",
  "CaR\\S]R^Q]R\\R^ RRRSSRTQSRRRT RRHSIRJQIRHRJ",
  "CaR^S_R`Q_R^R` RRVSWRXQWRVRX RRNSORPQORNRP RRFSGRHQGRFRH",
  "OU",
  24,
  24,
  24,
  24,
  24,
  23,
  23,
  23,
  23,
  23,
  24,
  24,
  24,
  24,
  24,
  24,
  "JZQ@S@UAVDVJUMSNQNOMNJNDOAQ@",
  "NVRDRN RR=Q>R?S>R=R?",
  23,
  23,
  "JZUFUN RQ@NJWJ",
  "JZV@O@NFPESEUFVHVKUMSNPNNM",
  "JZNHOFQESEUFVHVKUMSNQNOMNKNFOCPAR@U@",
  "JZM@W@PN",
  "JZQFOENCOAQ@S@UAVCUESFQFOGNINKOMQNSNUMVKVIUGSF",
  "JZVFUHSIQIOHNFNCOAQ@S@UAVCVHUKTMRNON",
  "I[LHXH RRBRN",
  "I[LHXH",
  "I[LJXJ RLFXF",
  "MWT=S>RAQFQJROSRTS",
  "MWP=Q>RASFSJROQRPS",
  "KZODON ROEQDSDUEVGVN",
  "JZQSSSUTVWV]U`SaQaO`N]NWOTQS",
  "JZVaNa RNVPURSRa",
  "JZNTPSSSUTVVVXUZNaVa",
  "JZNSVSRXSXUYV[V^U`SaPaN`",
  "JZUYUa RQSN]W]",
  "JZVSOSNYPXSXUYV[V^U`SaPaN`",
  "JZN[OYQXSXUYV[V^U`SaQaO`N^NYOVPTRSUS",
  "JZMSWSPa",
  "JZQYOXNVOTQSSSUTVVUXSYQYOZN\\N^O`QaSaU`V^V\\UZSY",
  "JZVYU[S\\Q\\O[NYNVOTQSSSUTVVV[U^T`RaOa",
  "I[L[X[ RRURa",
  "I[L[X[",
  "I[L]X] RLYXY",
  "MWTPSQRTQYQ]RbSeTf",
  "MWPPQQRTSYS]RbQePf",
  24,
  "KZOXQWSWUXVZVa RV`TaQaO`N^O\\Q[V[",
  "LYV`TaRaP`O^OZPXRWSWUXVZV[O\\",
  "KYQaO`N^NZOXQWSWUXVZV^U`SaQa",
  "KYNWVa RVWNa",
  "LYOXQWSWUXVZV^U`SaRaP`O^O]V\\",
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  "F[XMPMP[X[ RTGRFNFLGKHJJJPKRLSNTUT",
  "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH RSBG_ RZBN_",
  "F[WYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH RR[RM RRQSOTNVMXM",
  "HZTPMP RM[MFWF RJVRV",
  "H[LMTM RL[W[ RO[OIPGRFUFWG RLSTS",
  "D`I[IM RIOJNLMOMQNRPR[ RRPSNUMXMZN[P[[ RWHM`",
  "G]L[LFX[XF RHV\\V RHP\\P",
  "GyL[LFTFVGWHXJXMWOVPTQLQ R^MfM RaFaXbZd[f[ RlZn[r[tZuXuWtUrToTmSlQlPmNoMrMtN",
  "GmX[QQ RL[LFTFVGWHXJXMWOVPTQLQ R`Zb[f[hZiXiWhUfTcTaS`Q`PaNcMfMhN",
  "F^IFN[RLV[[F RHV\\V RHP\\P",
  "D`I[IFOFRGTIULUR RONOUPXRZU[[[[F",
  "I\\W[WF RWZU[Q[OZNYMWMQNOONQMUMWN RRHZH RXaNa",
  "F[HSQS RHNTN RWYVZS[Q[NZLXKVJRJOKKLINGQFSFVGWH",
  "G\\L[LF RX[OO RXFLR RLOTO",
  "JZLFXF RR[RF ROVUR ROPUL",
  "IoK[RFY[K[ R`b`QaObNdMgMiNjOkQkWjYiZg[d[bZ`X",
  "G]ITJSLRNSOTQUSTXOYLYIXGVFUFSGRIRLSOXTYVYWXYWZT[",
  "G\\L[LFTFVGWHXJXMWOVPTQLQ RHL\\L",
  "F[VGTFQFNGLIKKJOJRKVLXNZQ[S[VZWYWRSR RRCR^",
  "I[K[RFY[ RHV\\V RHP\\P",
  "H\\XZU[P[NZMYLWLUMSNRPQTPVOWNXLXJWHVGTFOFLG RRCR^",
  "HZVZT[P[NZMYLWLQMONNPMTMVN RRJR^",
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  "F^J[O[OWMVKTJQJLKIMGPFTFWGYIZLZQYTWVUWU[Z[",
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  "E_ZSJS RNWJSNO",
  "E_R[RK RNORKVO",
  "E_JSZS RVWZSVO",
  "E_RKR[ RVWR[NW",
  "E_JSZS RVWZSVO RNOJSNW",
  "E_R[RK RNORKVO RVWR[NW",
  "E_KLYZ RRLKLKS",
  "E_YLKZ RRLYLYS",
  "E_YZKL RRZYZYS",
  "E_KZYL RRZKZKS",
  "E_ZSJS RRWVO RNOJSNW",
  "E_JSZS RRONW RVWZSVO",
  "E_JWJQPQ RJQMTOUQTSRUQWRZU",
  "E_ZWZQTQ RZQWTUUSTQROQMRJU",
  "E_ZSJS RTOPSTW RNWJSNO",
  "E_R[RK RNURQVU RNORKVO",
  "E_JSZS RPOTSPW RVWZSVO",
  "E_RKR[ RVQRUNQ RVWR[NW",
  "E_JSVS RZOVSZW RNWJSNO",
  "E_ZSNS RJONSJW RVWZSVO",
  "E_ZOZW RJSZS RNWJSNO",
  "E_R[RK RV[N[ RNORKVO",
  "E_JOJW RZSJS RVWZSVO",
  "E_RKR[ RNKVK RVWR[NW",
  "E_N[V[ RR[RK RNWR[VW RNORKVO",
  "E_NWJSNO RJSWSYRZPYNWM",
  "E_VWZSVO RZSMSKRJPKNMM",
  "E_NWJSNO RJSWSYRZPYNWMUNTPTW",
  "E_VWZSVO RZSMSKRJPKNMMONPPPW",
  "E_PUJUJO RZWZQTQ RZQWTUUSTQROQMRJU",
  "E_JSZS RTOPW RNOJSNW RVWZSVO",
  "E_PWR[VY ROKLTVOR[",
  "E_V[VOJO RNSJONK",
  "E_N[NOZO RVSZOVK",
  "E_VKVWJW RNSJWN[",
  "E_NKNWZW RVSZWV[",
  "E_JOVOV[ RZWV[RW",
  "E_VKVWJW RNSJWN[",
  "E_OQKUGQ RYRYQXNVLSKQKNLLNKQKU",
  "E_UQYU]Q RKRKQLNNLQKSKVLXNYQYU",
  "E_KLYZ RKHYH RRLKLKS",
  "E_JWZW RJKJS RZSZ[ RZOJO RNSJONK RV[ZWVS",
  "E_[KUKUQ RMMLNKQKSLVNXQYSYVXXVYSYQXNUK",
  "E_IKOKOQ RWMXNYQYSXVVXSYQYNXLVKSKQLNOK",
  "E_ZSJSNO",
  "E_ZSJSNW",
  "E_R[RKVO",
  "E_R[RKNO",
  "E_JSZSVO",
  "E_JSZSVW",
  "E_RKR[VW",
  "E_RKR[NW",
  "E_ZWJW RJOZO RVSZOVK RN[JWNS",
  "E_N[NK RVKV[ RJONKRO RRWV[ZW",
  "E_JWZW RZOJO RNSJONK RV[ZWVS",
  "E_ZWJW RJOZO RN[JWNSJONK",
  "E_N[NK RVKV[ RJONKROVKZO",
  "E_JWZW RZOJO RV[ZWVSZOVK",
  "E_VKV[ RN[NK RZWV[RWN[JW",
  "E_JVZVVZ RZPJPNL",
  "E_ZVJVNZ RJPZPVL",
  "E_ZPMP RZVMV RRXVN ROXJSON",
  "E_MVWV RMPWP RSNQX ROXJSON RUNZSUX",
  "E_JVWV RJPWP RRNNX RUNZSUX",
  "E_ZPMP RZVMV ROXJSON",
  "E_ONO[ RUNU[ RWPRKMP",
  "E_JVWV RJPWP RUNZSUX",
  "E_UXUK ROXOK RMVR[WV",
  "E_MVWV RMPWP ROXJSON RUNZSUX",
  "E_OXON RUXUN RMVR[WV RWPRKMP",
  "E_[XOL RW\\KP RSLKLKT",
  "E_IXUL RM\\YP RQLYLYT",
  "E_INUZ RMJYV RQZYZYR",
  "E_[NOZ RWJKV RSZKZKR",
  "E_ZXOX RZSJS RZNON RQLJSQZ",
  "E_JXUX RJSZS RJNUN RSLZSSZ",
  "E_NWJSNO RZUWQTUQQNULSJS",
  "E_VWZSVO RJUMQPUSQVUXSZS",
  "E_NXVX RNSVS RR[RK RNORKVO",
  "E_VNNN RVSNS RRKR[ RVWR[NW",
  "E_ZSWS RSSQS RMSJS RNOJSNW",
  "E_R[RX RRTRR RRNRK RNORKVO",
  "E_JSMS RQSSS RWSZS RVWZSVO",
  "E_RKRN RRRRT RRXR[ RVWR[NW",
  "E_ZSJS RJWJO RNOJSNW",
  "E_JSZS RZOZW RVWZSVO",
  "E_ZPZVOVOXJSONOPZP",
  "E_U[O[OPMPRKWPUPU[",
  "E_JVJPUPUNZSUXUVJV",
  "E_OKUKUVWVR[MVOVOK",
  "E_U[O[OWUWU[ RUSOSOPMPRKWPUPUS",
  "E_W[M[MWOWOPMPRKWPUPUWWWW[",
  "E_ONUN RW[M[MWOWOPMPRKWPUPUWWWW[",
  "E_RKR[ RW[M[MWOWOPMPRKWPUPUWWWW[",
  "E_PPMPRKWPTP RU[O[OSMSRNWSUSU[",
  "E_PPMPRKWPTP RW[M[MWOWOSMSRNWSUSUWWWW[",
  "E_JNNNNPUPUNZSUXUVNVNXJXJN",
  "E_Z[NO RZKJKJ[ RUONONV",
  "E_JKVW RJ[Z[ZK ROWVWVP",
  "E_MPRKWPUPUVWVR[MVOVOPMP",
  "E_JSZS RVWZSVO RTRTTSVQWOWMVLTLRMPOOQOSPTR",
  "E_V[VK RNKN[ RZOVKRO RRWN[JW",
  "E_J[Z[ RJKZK RZSJS RVGZKVOZSVWZ[V_",
  "E_ZSJS RTWTO RNOJSNW",
  "E_JSZS RPOPW RVWZSVO",
  "E_JSZS RRORW RNOJSNW RVWZSVO",
  "E_ZSJS RWWWO RRWRO RNOJSNW",
  "E_JSZS RMOMW RRORW RVWZSVO",
  "E_JSZS RPOPW RTOTW RNWJSNO RVWZSVO",
  "E_NSZS RNWNOJSNW",
  "E_VSJS RVWVOZSVW",
  "E_NSVS RNWJSNONW RVWVOZSVW",
  "I[MLWL RKFR[YF",
  "HZVHUGSFPFNGMHLKLVMYNZP[S[UZVY",
  "H[WOVNTMPMNNMOLQLWMYNZP[S[UZVYWWWJVHUGSFOFMG",
  "I\\WPPP RM[W[WFMF",
  "I\\WQPQ RMFWFW[M[ RXCL`",
  "C`G[\\F ROFTFXHZJ\\N\\SZWXYT[O[KYIWGSGNIJKHOF",
  "I[K[RFY[K[",
  "I[YFR[KFYF",
  "C`\\QGQ R\\GOGKIIKGOGSIWKYO[\\[",
  "C`[CH^ R\\QGQ R\\GOGKIIKGOGSIWKYO[\\[",
  "E_JSZS RZZPZMYKWJTJRKOMMPLZL",
  "DaHP]P RHZUZYX[V]R]N[JYHUFHF",
  "DaI^\\C RHP]P RHZUZYX[V]R]N[JYHUFHF",
  "E_ZSJS RJZTZWYYWZTZRYOWMTLJL",
  "E_M[WQ RMZWP RMYWO RMXWN RMWWM RMVWL RMUWK RMTVK RMSUK RMRTK RMQSK RMPRK RMOQK RMNPK RMMOK RMLNK RN[WR RO[WS RP[WT RQ[WU RR[WV RS[WW RT[WX RU[WY RV[WZ RM[MKWKW[M[",
  "E_Z`ZFJFJ`",
  "E_ZFZ`J`JF",
  "E_Z`I`TSIF[F",
  0,
  "E_ZWJW RROR_ RJKZK",
  "E_JSZS RR[RK RRDQERFSERDRF",
  1,
  "KYID[_",
  "E_KOYW RR[RK RYOKW",
  "E_PQRPTQUSTURVPUOSPQ",
  "E_PQPU RQUQQ RRPRV RSUSQ RTQTU RPTRVTT RPRRPTR RPQRPTQUSTURVPUOSPQ",
  "IbMTQSS[bB",
  "IbMTQSS[bB RN@V@RESEUFVHVKUMSNPNNM",
  "IbMTQSS[bB RUFUN RQ@NJWJ",
  "E_XPWPUQQUOVMULSMQOPQQUUWVXV",
  "E_TQVPXQYSXUVVTUPQNPLQKSLUNVPUTQ",
  "E_JKJ[Z[",
  "E_ZKJ[Z[",
  "E_ZKJ[Z[ RPSRUTZT]",
  "E_Z[JSZK RSYTWUSTOSM",
  22,
  "H\\NUVQ RRDRb",
  "H\\ODOb RUDUb",
  "H\\LVXP RODOb RUDUb",
  "E_[[RKI[",
  "E_IKR[[K",
  "E_Z[ZQXMTKPKLMJQJ[",
  "E_JKJULYP[T[XYZUZK",
  "H\\L]M_O`Q_R]RISGUFWGXI",
  "D`H]I_K`M_N]NIOGQFSGTI RP]Q_S`U_V]VIWGYF[G\\I",
  "@dD]E_G`I_J]JIKGMFOGPI RL]M_O`Q_R]RISGUFWGXI RT]U_W`Y_Z]ZI[G]F_G`I",
  "H\\L]M_O`Q_R]RISGUFWGXI RRMUNWPXSWVUXRYOXMVLSMPONRM",
  "D`H]I_K`M_N]NIOGQFSGTI RP]Q_S`U_V]VIWGYF[G\\I RVMYN[P\\S[VYXVYNYKXIVHSIPKNNMVM",
  "@dD]E_G`I_J]JIKGMFOGPI RL]M_O`Q_R]RISGUFWGXI RT]U_W`Y_Z]ZI[G]F_G`I RZM]N_P`S_V]XZYJYGXEVDSEPGNJMZM",
  "H\\URXU[R RLSMPONRMUNWPXSXU RL]M_O`Q_R]RISGUFWGXI",
  "H\\UQXT[Q RL]M_O`Q_R]RISGUFWGXI RLSMPONRMUNWPXSWVUXRYOXMVLS",
  "H\\UUXR[U RL]M_O`Q_R]RISGUFWGXI RLSMPONRMUNWPXSWVUXRYOXMVLS",
  "E_KXLYKZJYKXKZ RRLSMRNQMRLRN RYXZYYZXYYXYZ",
  "E_YNXMYLZMYNYL RRZQYRXSYRZRX RKNJMKLLMKNKL",
  "JZRXSYRZQYRXRZ RRLSMRNQMRLRN",
  "E_LXMYLZKYLXLZ RLLMMLNKMLLLN RXXYYXZWYXXXZ RXLYMXNWMXLXN",
  "E_JSZS RRFQGRHSGRFRH",
  "E_JSTS RYXZYYZXYYXYZ RYLZMYNXMYLYN",
  "E_JSZS RLXMYLZKYLXLZ RLLMMLNKMLLLN RXXYYXZWYXXXZ RXLYMXNWMXLXN",
  "E_JSKRNQQRSTVUYTZS RRXSYRZQYRXRZ RRLSMRNQMRLRN",
  "E_JSKRNQQRSTVUYTZS",
  "E_ZSYRVQSRQTNUKTJS",
  "E_WPYQZSYUWVTUPQMPKQJSKUMV",
  "E_JSKNLLNKPLQNSXTZV[XZYXZS",
  "E_RKSLTOSRQTPWQZR[",
  "E_JSKRNQQRSTVUYTZS RVKN[",
  "E_ZPJP RZVYWVXSWQUNTKUJV",
  "E_JVZV RJPKONNQOSQVRYQZP",
  "E_JVZV RJPKONNQOSQVRYQZP RVKN[",
  "E_JYZY RJSZS RJMKLNKQLSNVOYNZM",
  "E_JYZY RJSZS RUPO\\ RJMKLNKQLSNVOYNZM",
  "E_JYZY RJSZS RJMKLNKQLSNVOYNZM RXGL_",
  "E_JVKUNTQUSWVXYWZV RJPKONNQOSQVRYQZP",
  "E_JVKUNTQUSWVXYWZV RJPKONNQOSQVRYQZP RVKN[",
  "E_JYZY RJSKRNQQRSTVUYTZS RJMKLNKQLSNVOYNZM",
  "E_JYKXNWQXSZV[YZZY RJSKRNQQRSTVUYTZS RJMKLNKQLSNVOYNZM",
  "E_ZYJY RZSJS RZMYLVKSLQNNOKNJM",
  "E_JXLWPVTVXWZX RJNLOPPTPXOZN",
  "E_JVNVNWOYQZSZUYVWVVZV RJPNPNOOMQLSLUMVOVPZP",
  "E_ZVJV RJPNPNOOMQLSLUMVOVPZP",
  "E_JPZP RZVJV RRHQIRJSIRHRJ",
  "E_JPZP RZVJV RRXSYRZQYRXRZ RRLSMRNQMRLRN",
  "E_JPZP RZVJV RKJLKKLJKKJKL RYZZ[Y\\X[YZY\\",
  "E_ZPJP RJVZV RYJXKYLZKYJYL RKZJ[K\\L[KZK\\",
  "AcNP^P R^VNV RGVHWGXFWGVGX RGNHOGPFOGNGP",
  "AcVPFP RFVVV R]V\\W]X^W]V]X R]N\\O]P^O]N]P",
  "E_JPZP RZVJV RPQRPTQUSTURVPUOSPQ",
  "E_JPZP RZVJV RRJPIOGPERDTEUGTIRJ",
  "E_JPZP RZVJV RNJOHQGSGUHVJ",
  "E_JPZP RZVJV RNJRGVJ",
  "E_JPZP RZVJV RNGRJVG",
  "E_JPZP RZVJV RRATGOCUCPGRA",
  "E_JPZP RZVJV RR?NJVJR?",
  "E_JPZP RYC]C RZVJV R]?[@ZBZJ RM?MJKJIIHGHEICKBMB RQFVFVCUBRBQCQIRJUJ",
  "E_JPZP RZVJV RMBMJ RMCNBQBRCRJ RRCSBVBWCWJ",
  "E_JPZP RZVJV RRHSIRJQIRHRJ RN@P?S?U@VBUDSE",
  "E_JPZP RTMPY RZVJV",
  "E_JYZY RJSZS RJMZM",
  "E_JYZY RJSZS RJMZM RXGL_",
  "E_J\\Z\\ RJPZP RJJZJ RZVJV",
  "E_ZZJZ RZVJPZJ",
  "E_JZZZ RJVZPJJ",
  "E_J]Z] RZWJW RZSJMZG",
  "E_Z]J] RJWZW RJSZMJG",
  "E_J]Z] RTTP` RZWJW RZSJMZG",
  "E_JWZW RTTP` RZ]J] RJSZMJG",
  "=gRMBSRY RbMRSbY",
  "=gRMbSRY RBMRSBY",
  "I[OCPDRGSITLUQUUTZS]R_PbOc RUcTbR_Q]PZOUOQPLQIRGTDUC",
  "E_JXLWPVTVXWZX RJNLOPPTPXOZN RVKN[",
  "E_ZMJSZY RVKN[",
  "E_JMZSJY RVKN[",
  "E_ZZJZ RZVJPZJ RXGL_",
  "E_JZZZ RJVZPJJ RXGL_",
  "E_ZVJPZJ RJZKYNXQYS[V\\Y[ZZ",
  "E_JVZPJJ RJZKYNXQYS[V\\Y[ZZ",
  "E_ZVJPZJ RJZKYNXQYS[V\\Y[ZZ RXGL_",
  "E_JVZPJJ RJZKYNXQYS[V\\Y[ZZ RXGL_",
  "E_JSZYJ_ RZSJMZG",
  "E_ZSJYZ_ RJSZMJG",
  "E_JSZYJ_ RZSJMZG RXGL_",
  "E_ZSJYZ_ RJSZMJG RXGL_",
  "E_ZKXNVPRRJSRTVVXXZ[",
  "E_JKLNNPRRZSRTNVLXJ[",
  "E_JVRWVYX[Z^ RZHXKVMROJPRQVSXUZX",
  "E_ZVRWNYL[J^ RJHLKNMROZPRQNSLUJX",
  "E_J[KZNYQZS\\V]Y\\Z[ RZHXKVMROJPRQVSXUZX",
  "E_J[KZNYQZS\\V]Y\\Z[ RJXLUNSRQZPRONMLKJH",
  "E_ZKXNVPRRJSRTVVXXZ[ RVKN[",
  "E_JKLNNPRRZSRTNVLXJ[ RVKN[",
  "E_ZMNMLNKOJQJUKWLXNYZY",
  "E_JMVMXNYOZQZUYWXXVYJY",
  "E_ZMNMLNKOJQJUKWLXNYZY RVKN[",
  "E_JMVMXNYOZQZUYWXXVYJY RVKN[",
  "E_J\\Z\\ RZJNJLKKLJNJRKTLUNVZV",
  "E_Z\\J\\ RJJVJXKYLZNZRYTXUVVJV",
  "E_J\\Z\\ RZJNJLKKLJNJRKTLUNVZV RXGL_",
  "E_Z\\J\\ RJJVJXKYLZNZRYTXUVVJV RXGL_",
  "E_J\\Z\\ RZJNJLKKLJNJRKTLUNVZV RSYQ_",
  "E_Z\\J\\ RJJVJXKYLZNZRYTXUVVJV RSYQ_",
  "E_JKJULYP[T[XYZUZK ROSUS RSUUSSQ",
  "E_JKJULYP[T[XYZUZK RRRQSRTSSRRRT",
  "E_JKJULYP[T[XYZUZK RLSXS RRMRY",
  "E_ZYJYJMZM",
  "E_JYZYZMJM",
  "E_Z\\J\\ RZVJVJJZJ",
  "E_J\\Z\\ RJVZVZJJJ",
  "E_Z[ZKJKJ[",
  "E_JKJ[Z[ZK",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RLSXS RRMRY",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RLSXS",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RMNWX RWNMX",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RWFM^",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RRRQSRTSSRRRT",
  47,
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RRNRS RMQRSWQ ROWRSUW",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RLUXU RLQXQ",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RNSVS",
  "E_JKZKZ[J[JK RLSXS RRMRY",
  "E_JKZKZ[J[JK RLSXS",
  "E_JKZKZ[J[JK RMNWX RWNMX",
  "E_JKZKZ[J[JK RRRQSRTSSRRRT",
  "E_J[JK RJSZS",
  "E_Z[ZK RZSJS",
  "E_ZKJK RRKR[",
  "E_J[Z[ RR[RK",
  "I[NSVS RNKN[",
  "I[NVVV RNPVP RNKN[",
  "E_JVZV RJPZP RJKJ[",
  "E_JKJ[ RPSZS RPKP[",
  "E_JKJ[ ROKO[ RTKT[ RYSTS",
  "E_JKJ[ RPVYV RPPYP RPKP[",
  "E_J[JK RJSZS RXGL_",
  "E_JVZV RJPZP RJKJ[ RXGL_",
  "E_JKJ[ RPSZS RPKP[ RXGL_",
  "E_JKJ[ RPVYV RPPYP RPKP[ RXGL_",
  "E_VKXLYNXPVQRRJSRTVUXVYXXZV[",
  "E_NKLLKNLPNQRRZSRTNULVKXLZN[",
  "E_JSZYZMJS",
  "E_ZSJYJMZS",
  "E_Z[J[ RJQZWZKJQ",
  "E_J[Z[ RZQJWJKZQ",
  "BbXQXU RYQYU RZPZV R[Q[U R\\Q\\U RMSLQJPHQGSHUJVLUMSWSXUZV\\U]S\\QZPXQWS",
  "BbLQLU RKQKU RJPJV RIQIU RHQHU RWSXQZP\\Q]S\\UZVXUWSMSLUJVHUGSHQJPLQMS",
  "E_JSTSUUWVYUZSYQWPUQTS",
  "E_JSNS RR[RW RRKRO RZSVS",
  "I[NFVF RRFR[",
  "E_J[Z[ RZKRVJK",
  "E_ZKJK RJ[RPZ[",
  "E_JKZK RZPR[JP",
  "E_JKJ[Z[ RJOLOQQTTVYV[",
  "E_Z[ZKJ[Z[",
  "Bb_`REE`",
  "BbEFRa_F",
  "Bb]`]O\\KZHWFSEQEMFJHHKGOG`",
  "BbGFGWH[J^M`QaSaW`Z^\\[]W]F",
  "E_RaJSRFZSRa",
  26,
  "I[RRTXOTUTPXRR",
  "E_ZSJS RRXSYRZQYRXRZ RRLSMRNQMRLRN RLMXY RXMLY",
  "E_JKZ[ZKJ[JK",
  "E_ZKJ[JKZ[",
  "E_JKZ[ZKJ[",
  "E_JKZ[ RRSJ[",
  "E_ZKJ[ RRSZ[",
  "E_ZVJV RZPYOVNSOQQNRKQJP",
  "E_JKMMOOQSR[SSUOWMZK",
  "E_Z[WYUWSSRKQSOWMYJ[",
  "E_ZPSPQQPSQUSVZV RZ\\Q\\N[KXJUJQKNNKQJZJ",
  "E_JPQPSQTSSUQVJV RJ\\S\\V[YXZUZQYNVKSJJJ",
  "E_U[UTTRRQPROTO[ R[[[RZOWLTKPKMLJOIRI[",
  "E_OKORPTRUTTURUK RIKITJWMZP[T[WZZW[T[K",
  "E_RKR[ RL[LSMPNOQNSNVOWPXSX[",
  "E_JPZP RZVJV RODOb RUDUb",
  "E_ZMJSZY RYRXSYTZSYRYT",
  "E_JMZSJY RKRJSKTLSKRKT",
  "5oJM:SJY RZMJSZY RjMZSjY",
  "5oZMjSZY RJMZSJY R:MJS:Y",
  "E_ZSJS RJWZ[J_ RZOJKZG",
  "E_JSZS RZWJ[Z_ RJOZKJG",
  "E_ZLJL RZPJVZ\\",
  "E_JLZL RJPZVJ\\",
  "E_JPROVMXKZH RZ^X[VYRWJVRUVSXQZN",
  "E_ZPRONMLKJH RJ^L[NYRWZVRUNSLQJN",
  "E_JPROVMXKZH RZ^X[VYRWJVRUVSXQZN RXGL_",
  "E_ZPRONMLKJH RJ^L[NYRWZVRUNSLQJN RXGL_",
  "E_Z\\J\\ RZVJVJJZJ RXGL_",
  "E_J\\Z\\ RJVZVZJJJ RXGL_",
  "E_Z\\J\\ RZVJVJJZJ RSYQ_",
  "E_J\\Z\\ RJVZVZJJJ RSYQ_",
  "E_ZVJPZJ RJZKYNXQYS[V\\Y[ZZ RSWQ]",
  "E_JVZPJJ RJZKYNXQYS[V\\Y[ZZ RSWQ]",
  "E_J[KZNYQZS\\V]Y\\Z[ RZHXKVMROJPRQVSXUZX RSXQ^",
  "E_J[KZNYQZS\\V]Y\\Z[ RJXLUNSRQZPRONMLKJH RSXQ^",
  "E_JSZYZMJS RXGL_",
  "E_ZSJYJMZS RXGL_",
  "E_Z[J[ RJQZWZKJQ RXGL_",
  "E_J[Z[ RZQJWJKZQ RXGL_",
  "CaR\\S]R^Q]R\\R^ RRRSSRTQSRRRT RRHSIRJQIRHRJ",
  "CaHRISHTGSHRHT RRRSSRTQSRRRT R\\R]S\\T[S\\R\\T",
  "Ca\\H[I\\J]I\\H\\J RRRQSRTSSRRRT RH\\G]H^I]H\\H^",
  "CaHHIIHJGIHHHJ RRRSSRTQSRRRT R\\\\]]\\^[]\\\\\\^",
  ">`BQ\\Q R\\GOGKIIKGOGSIWKYO[\\[",
  ">`GQ\\Q R\\M\\U R\\GOGKIIKGOGSIWKYO[\\[",
  "E_JSZS RZPZV RZZPZMYKWJTJRKOMMPLZL",
  "C`\\QGQ R\\GOGKIIKGOGSIWKYO[\\[ RR@QARBSAR@RB",
  "C`GA\\A R\\QGQ R\\[O[KYIWGSGOIKKIOG\\G",
  "E_JSZS RZGJG RZLPLMMKOJRJTKWMYPZZZ",
  "C`G`\\` R\\PGP R\\FOFKHIJGNGRIVKXOZ\\Z",
  "C`HT\\T RHN\\N R\\GOGKIIKGOGSIWKYO[\\[",
  "DfbQHQ RHGUGYI[K]O]S[WYYU[H[",
  "Df]QHQ RHMHU RHGUGYI[K]O]S[WYYU[H[",
  "E_ZSJS RJPJV RJZTZWYYWZTZRYOWMTLJL",
  "Da]AHA RHQ]Q RH[U[YY[W]S]O[KYIUGHG",
  "E_ZSJS RJGZG RJLTLWMYOZRZTYWWYTZJZ",
  "C`GQ\\Q R\\GGGG[\\[",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RZKJ[",
  "E_JQRWROZU",
  "E_J[JORGZOZ[J[",
  "E_NORKVO",
  "E_VWR[NW",
  "E_ZKJK RJ[RPZ[",
  "E_JNZN RJHZH RJ[RSZ[",
  "H\\RDSETGSIRJQLRNSOTQSSRTQVRXSYT[S]R^Q`Rb",
  "KYQbQDVD",
  "KYSbSDND",
  "KYQDQbVb",
  "KYSDSbNb",
  "E_RWR[ RVSZS",
  "E_RWR[ RNSJS",
  "E_RORK RVSZS",
  "E_RORK RNSJS",
  "E_ZQJQJV",
  "D`[JZLYPYVZZ[\\Y[UZOZK[I\\JZKVKPJLIJKKOLULYK[J",
  "E_JSJQLMPKTKXMZQZS",
  "E_JSJQLMPKTKXMZQZS RJSZS",
  "E_JMLLPKTKXLZMR[JM",
  "E_PUJ[ RTKWLYNZQYTWVTWQVOTNQONQLTK",
  "E_JSZS RR[RK RVRUPSOQOOPNRNTOVQWSWUVVTVR",
  "E_JWZW RJOZO RNKN[ RVKV[",
  "E_LPXPZO[MZKXJVKUMUYV[X\\Z[[YZWXVLVJWIYJ[L\\N[OYOMNKLJJKIMJOLP",
  "E_ZUJUJP",
  "E_RORSUS RPKTKXMZQZUXYT[P[LYJUJQLMPK",
  "E_M[RVW[ RN[RWV[ RP[RYT[ RS[RZQ[ RU[RXO[ RYMRPKMROYM RJFZFZKYMKTJVJ[Z[ZVYTKMJJJF",
  "JZVFNFNM",
  "JZNFVFVM",
  "JZV[N[NT",
  "JZN[V[VT",
  "H\\RbRMSITGVFXGYI",
  "H\\RDRYQ]P_N`L_K]",
  "E_JUKTMSRRWSYTZU",
  "E_ZQYRWSRTMSKRJQ",
  "E_LKHK RXK\\K RNORKVO",
  "@dXK^K RFKLKX[^[",
  "AfJKZ[ RZKJ[ RFKZKbSZ[F[FK",
  "AcJKZ[ RZKJ[ RFK^K^[F[FK",
  "9k>VfV R>LfL RCQCL RD[DV REVEQ RFLFG RHQHL RJVJQ RK[KV RKLKG RMQML ROVOQ RPLPG RRQRL RTVTQ RULUG RWQWL RYVYQ RZ[ZV RZLZG R\\Q\\L R^V^Q R_L_G R`[`V R>QaQaL R>[>GfGf[>[",
  "KYUcOSUC",
  "KYOcUSOC",
  ">cZKJ[ RJKZ[ R^KJKBSJ[^[^K",
  "AcKOKW RR[YW RRKYO RRE^L^ZRaFZFLRE",
  "H\\PNKX RYNTX RVRUPSOQOOPNRNTOVQWSWUVVTVR",
  "E_N[J[JW RZSRSJ[ RVRUPSOQOOPNRNTOVQWSWUVVTVR",
  "E_JSZS RNYVY RVMNM",
  "E_RPRKNN RZPZKVN RRKJ[R[ZK",
  "H\\LS[S RRMRY RXP[SXV RVRUPSOQOOPNRNTOVQWSWUVVTVR",
  "E_ZSJ\\JJZS RJSZS",
  "E_J[JRZ[J[",
  "E_JWJ[Z[ZW",
  "E_VWR[NW",
  "D`JaZa RJFZF RRFRa",
  "D`MFWFWaMaMF",
  "D`IF[F[aIaIF RJPZP RZVJV",
  "D`IF[F[aIaIF RZSJS RRXSYRZQYRXRZ RRLSMRNQMRLRN",
  "D`IF[F[aIaIF RRJ[SR\\ISRJ",
  "D`IF[F[aIaIF RPQRPTQUSTURVPUOSPQ",
  "D`IF[F[aIaIF RPKTKXMZQZUXYT[P[LYJUJQLMPK",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RRbRD",
  47,
  "E_JSZS RZKJ[",
  "E_JSZS RJKZ[",
  "D`IaIF[F[aIa[F",
  "D`[a[FIFIa[aIF",
  "D`IF[F[aIaIF RZMJSZY",
  "D`IF[F[aIaIF RJMZSJY",
  "E_ZSJS RNWJSNO RR[RK",
  "E_JSZS RVWZSVO RR[RK",
  "D`IF[F[aIaIF RZSJS RNWJSNO",
  "D`IF[F[aIaIF RJSZS RVWZSVO",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RLGX_",
  "E_J[Z[ RR[RK RZaJa",
  "E_RKX[L[RK RRbRD",
  "D`IF[F[aIaIF RIKR[[K",
  "D`IF[F[aIaIF RRKX[L[RK",
  "E_ZKJK RRKR[ RVRUPSOQOOPNRNTOVQWSWUVVTVR",
  "E_R[RK RNORKVO RJSZS",
  "D`IF[F[aIaIF RR[RK RNORKVO",
  "E_ZKJK RRKR[ RMEWE",
  "E_R[LKXKR[ RRbRD",
  "D`IF[F[aIaIF R[[RKI[",
  "D`IF[F[aIaIF RR[LKXKR[",
  "E_J[Z[ RR[RK RPQRPTQUSTURVPUOSPQ",
  "E_RKR[ RVWR[NW RJSZS",
  "D`IF[F[aIaIF RRKR[ RVWR[NW",
  "JZJ]Z] RSFQJ",
  "E_RKX[L[RK RJ]Z]",
  "E_RJ[SR\\ISRJ RJ]Z]",
  "E_PQRPTQUSTURVPUOSPQ RJ]Z]",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RJ]Z]",
  "E_Z[ZQXMTKPKLMJQJ[ RPQRPTQUSTURVPUOSPQ",
  "D`IF[F[aIaIF RSFQJ",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RRPTVORURPVRP",
  "D`IF[F[aIaIF RRYSZR[QZRYR[ RRNSORPQORNRP",
  "E_ZKJK RRKR[ RNDOENFMENDNF RVDWEVFUEVDVF",
  "E_R[LKXKR[ RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "E_RKWZJQZQMZRK RNDOENFMENDNF RVDWEVFUEVDVF",
  "E_PQRPTQUSTURVPUOSPQ RNIOJNKMJNINK RVIWJVKUJVIVK",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RNDOENFMENDNF RVDWEVFUEVDVF",
  "E_JKJULYP[T[XYZUZK RRbRD",
  "E_ZMNMLNKOJQJUKWLXNYZY RRbRD",
  "E_JSKRNQQRSTVUYTZS RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "E_JMZSJY RNFOGNHMGNFNH RVFWGVHUGVFVH",
  "E_JSZS RSZS[R]Q^",
  "E_R[LKXKR[ RJSKRNQQRSTVUYTZS",
  "H\\QFSFUGVHWJXNXSWWVYUZS[Q[OZNYMWLSLNMJNHOGQF RJPKONNQOSQVRYQZP",
  "E_JSKRNQQRSTVUYTZS RRbRD",
  "MWSZS[R]Q^ RRNSORPQORNRP RJ]Z]",
  "D`IF[F[aIaIF RJPZP RTMPY RZVJV",
  "D`IF[F[aIaIF RQYRZQ[PZQYQ[ RMGOFTFVGWIWKVMUNSORPQRQS",
  "E_IKR[[K RJSKRNQQRSTVUYTZS",
  "E_[[RKI[ RJSKRNQQRSTVUYTZS",
  36,
  "H\\MbMQNOONQMTMVNWOXQXWWYVZT[Q[OZMX",
  43,
  "H]YMVWUYTZR[P[NZMYLVLRMONNPMRMTNUOVQWXXZZ[ RJ]Z]",
  "HZLTST RVZT[P[NZMYLWLQMONNPMTMVN RJ]Z]",
  "MXRMRXSZU[ RJ]Z]",
  "G]RTRX RMMLNKPKXLZN[O[QZRXSZU[V[XZYXYPXNWM RJ]Z]",
  34,
  "IbMTQSS[bB RXL`L",
  "A_J_F_F[ RJKJ[Z[ RF_OVEQOG",
  "E_JWNWN[V[VWZW",
  "E_NSN[J[ RVSV[Z[ RJSJQLMPKTKXMZQZSJS",
  "E_PQPU RQUQQ RRPRV RSUSQ RTQTU RPTRVTT RPRRPTR RPQRPTQUSTURVPUOSPQ RRbRD",
  "E_VWR[NW ROEQDSDUEVGVN RVMTNQNOMNKOIQHVH",
  "BbF[^[ RGLIKKKMLNNNU RUSVTUUTTUSUU R]S^T]U\\T]S]U RNTLUIUGTFRGPIONO",
  "BbF[N[ RV[^[ RGLIKKKMLNNNU RWLYK[K]L^N^U RNTLUIUGTFRGPIONO R^T\\UYUWTVRWPYO^O",
  "BbHPDP RJUFX RJKFH R^XZU R^HZK R`P\\P RTTRUPUNTMRMQNNPLRKVKTU",
  "=_RKR[B[BKRK RPKTKXMZQZUXYT[P[LYJUJQLMPK",
  "E_JKZKZ[J[JK RRbRD",
  "C_ESUS RQWUSQO RJWJ[Z[ZKJKJO",
  "@dX[^[ RZO^KZG RF[L[XK^K",
  "E_KOYW RR[RK RYOKW RRMONMPLSMVOXRYUXWVXSWPUNRM",
  "E_JSOSR[USZS RPKTKXMZQZUXYT[P[LYJUJQLMPK",
  "E_R[KOYOR[ RPKTKXMZQZUXYT[P[LYJUJQLMPK",
  "E_STJK RJOJKNK RSKTKXMZQZUXYT[P[LYJUJT",
  "D`KNKROR RYRWPTOPOMPKR RNXMVKUIVHXIZK[MZNX RVXWZY[[Z\\X[VYUWVVX",
  "E_I[N[NKVKV[[[",
  "E_I[V[VK RN[NK[K",
  "E_JKZK RJSRKZSR[JS",
  "E_Z[J[ RZSR[JSRKZS",
  "E_JKZK RJSRKZSR[JS RJSZS",
  "E_Z[J[ RZSR[JSRKZS RJSZS",
  "E_JVLV RJPZP RQVSV RXVZV",
  "BbL[FQLGXG^QX[L[",
  "D`IF[F[aIaIF",
  "MWTFQL",
  "AcZSJS RRORK RR[RW RNOJSNW R^[F[FK^K^[",
  "AcJSZS RRWR[ RRKRO RVWZSVO RFK^K^[F[FK",
  "BbLHQHQC RLSLHQCXCXSLS RLKJKHLGNGXHZJ[Z[\\Z]X]N\\LZKXK",
  "BbROJW RZORW RGXGNHLJKZK\\L]N]X\\ZZ[J[HZGX",
  "H\\XDVGUITLSQR[Rb",
  22,
  "H\\XbV_U]TZSURKRD",
  "H\\LDNGOIPLQQR[Rb",
  22,
  "H\\LbN_O]PZQURKRD",
  "H\\XGRGRb",
  22,
  "H\\X_R_RD",
  "H\\LGRGRb",
  22,
  "H\\L_R_RD",
  "H\\XDTHSJRNRb",
  "H\\RDRIQMPOLSPWQYR]Rb",
  "H\\XbT^S\\RXRD",
  22,
  "H\\LDPHQJRNRb",
  "H\\RDRISMTOXSTWSYR]Rb",
  "H\\LbP^Q\\RXRD",
  22,
  "H\\HS\\S",
  "H\\WDSHRKR[Q^Mb",
  "H\\MDQHRKR[S^Wb",
  "E_VbIF\\F",
  "E_VDI`\\`",
  ">fC^CYaYa^",
  ">fCHCMaMaH",
  ">fC^CYaYa^ RaHaMCMCH",
  "IbMTQSS[bB",
  22,
  22,
  "H\\HG\\G",
  "H\\HM\\M",
  "H\\\\YHY",
  "H\\\\_H_",
  "E_UFOFO[",
  "E_U[O[OF",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RRbRD",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RZEJE RRERa",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RJaZa RRaRE",
  "E_RK[[I[RK RRbRD",
  "E_RK[[I[RK RZEJE RRERa",
  "E_RK[[I[RK RJaZa RRaRE",
  "E_JSKRNQQRSTVUYTZS RRbRD",
  "E_JSKRNQQRSTVUYTZS RZEJE RRERa",
  "E_JSKRNQQRSTVUYTZS RJaZa RRaRE",
  "E_JaZa RRaRE",
  "E_ZEJE RRERa",
  "E_OFUFU[",
  "E_O[U[UF",
  "D`TFQL RMKJKJ[Z[ZKWK",
  "E_IWN\\NZZZZKTKTTNTNRIW",
  "E_Z[J[ RJVRKZV",
  22,
  "H\\NQNROTQUSUUTVRVQ",
  "H\\NQNROTQUSUUTVRVQ RMKWK",
  "H\\NQNROTQUSUUTVRVQ RW[M[",
  "CaGQGRHTJULUNTOROQ RUQURVTXUZU\\T]R]Q RGK]K",
  "CaGQGRHTJULUNTOROQ RUQURVTXUZU\\T]R]Q R][G[",
  "E_JQJRKTMUOUQTRRRQ RRRSTUUWUYTZRZQ",
  "E_JUZUZP",
  "E_JPJUZUZP",
  "E_RPRU RJPJUZUZP",
  "E_HO\\O RLUXU RRFRO RT[P[",
  "E_HS\\S RJMZMZYJYJM",
  ">fB]C\\FZHYKXPWTWYX\\Y^Za\\b]",
  ">fbIaJ^L\\MYNTOPOKNHMFLCJBI",
  ">fB^B]C[EZOZQYRWSYUZ_Za[b]b^",
  ">fbHbIaK_LULSMROQMOLELCKBIBH",
  ">fB^FY^Yb^",
  ">fbH^MFMBH",
  "E_I[NKVK[[I[",
  "AcRE^L^ZRaFZFLRE RQLSLVMXOYRYTXWVYSZQZNYLWKTKRLONMQL",
  0,
  "E_HXMN\\NWXHX",
  "E_JSZS RJSKNLLNKPLQNSXTZV[XZYXZS",
  "E_LMXY RXMLY RPQRPTQUSTURVPUOSPQ",
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  "E_KKK[ RL[LK RMKM[ RN[NK ROKO[ RP[PK RQKQ[ RR[RK RSKS[ RT[TK RUKU[ RV[VK RWKW[ RX[XK RYKY[ RJKZKZ[J[JK",
  "E_JKZKZ[J[JK",
  "E_KLMKWKYLZNZXYZW[M[KZJXJNKL",
  "E_JKZKZ[J[JK RPPPV RQVQP RRPRV RSVSP RTPTV ROVOPUPUVOV",
  "E_JWZW RJSZS RJOZO RJKZKZ[J[JK",
  "E_NKN[ RRKR[ RVKV[ RJKZKZ[J[JK",
  "E_JWZW RJSZS RJOZO RNKN[ RRKR[ RVKV[ RJKZKZ[J[JK",
  "E_JKZ[ RN[JW RT[JQ RZUPK RZOVK RJKZKZ[J[JK",
  "E_J[ZK RJUTK RJONK RP[ZQ RV[ZW RJKZKZ[J[JK",
  "E_J[ZK RJUTK RJONK RJKZ[ RN[JW RP[ZQ RT[JQ RV[ZW RZUPK RZOVK RJKZKZ[J[JK",
  "E_PPPV RQVQP RRPRV RSVSP RTPTV ROVOPUPUVOV",
  "E_OVOPUPUVOV",
  "E_JXTN RJWSN RJVRN RJUQN RJTPN RJSON RJRNN RJQMN RJPLN RJOKN RKXUN RLXVN RMXWN RNXXN ROXYN RPXZN RQXZO RRXZP RSXZQ RTXZR RUXZS RVXZT RWXZU RXXZV RYXZW RJNZNZXJXJN",
  "E_JNZNZXJXJN",
  "E_M[WQ RMZWP RMYWO RMXWN RMWWM RMVWL RMUWK RMTVK RMSUK RMRTK RMQSK RMPRK RMOQK RMNPK RMMOK RMLNK RN[WR RO[WS RP[WT RQ[WU RR[WV RS[WW RT[WX RU[WY RV[WZ RM[MKWKW[M[",
  "E_M[MKWKW[M[",
  "E_NNLP RONKR RPNJT RQNIV RRNHX RSNIX RTNJX RUNKX RVNLX RWNMX RXVVX RXNNX RYTUX RYNOX RZRTX RZNPX R[PSX R[NQX R\\NRX RHXMN\\NWXHX",
  "E_HXMN\\NWXHX",
  "E_JZJ[ RKXK[ RLVL[ RMTM[ RNSN[ ROQO[ RPOP[ RQMQ[ RRKR[ RSMS[ RTOT[ RUQU[ RVSV[ RWTW[ RXVX[ RYXY[ RZ[RLJ[ RZZZ[ RRK[[I[RK",
  "E_RK[[I[RK",
  "E_OUOV RPSPV RQQQV RRORV RSQSV RTSTV RUUUV ROVRPUV RROVVNVRO",
  "E_ROVVNVRO",
  "E_KKK[ RLLLZ RMLMZ RNMNY ROMOY RPNPX RQNQX RRORW RSPSV RTPTV RUQUU RVQVU RWSXS RWRWT RJKYSJ[ RZSJ\\JJZS",
  "E_ZSJ\\JJZS",
  "E_PPPV RQQQU RRQRU RSSUS RSRST ROPUSOV RVSOWOOVS",
  "E_VSOWOOVS",
  "E_KNKX RLNLX RMOMW RNONW ROOOW RPPPV RQPQV RRPRV RSQSU RTQTU RURUT RVRVT RWRWT RXSWS RJNYSJX RZSJYJMZS",
  "E_ZSJYJMZS",
  "E_ZLZK RYNYK RXPXK RWRWK RVSVK RUUUK RTWTK RSYSK RR[RK RQYQK RPWPK ROUOK RNSNK RMRMK RLPLK RKNKK RJKRZZK RJLJK RR[IK[KR[",
  "E_R[IK[KR[",
  "E_UQUP RTSTP RSUSP RRWRP RQUQP RPSPP ROQOP RUPRVOP RRWNPVPRW",
  "E_RWNPVPRW",
  "E_Y[YK RXZXL RWZWL RVYVM RUYUM RTXTN RSXSN RRWRO RQVQP RPVPP ROUOQ RNUNQ RMSLS RMTMR RZ[KSZK RJSZJZ\\JS",
  "E_JSZJZ\\JS",
  "E_TVTP RSUSQ RRURQ RQSOS RQTQR RUVOSUP RNSUOUWNS",
  "E_NSUOUWNS",
  "E_YXYN RXXXN RWWWO RVWVO RUWUO RTVTP RSVSP RRVRP RQUQQ RPUPQ ROTOR RNTNR RMTMR RLSMS RZXKSZN RJSZMZYJS",
  "E_JSZMZYJS",
  "E_JRJT RKUKQ RLPLV RMWMO RNNNX ROYOM RPLPZ RQ[QK RRJR\\ RS[SK RTLTZ RUYUM RVNVX RWWWO RXPXV RYUYQ RZRZT RRJ[SR\\ISRJ",
  "E_RJ[SR\\ISRJ",
  "E_RJ[SR\\ISRJ RPRPT RQUQQ RRPRV RSUSQ RTRTT RRPUSRVOSRP",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RPQPU RQUQQ RRPRV RSUSQ RTQTU RPTRVTT RPRRPTR RPQRPTQUSTURVPUOSPQ",
  "E_RaJSRFZSRa",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK",
  "E_JQKO RKWJU RNLPK RP[NZ RTKVL RVZT[ RYOZQ RZUYW",
  "E_NLNZ RRKR[ RVLVZ RPKTKXMZQZUXYT[P[LYJUJQLMPK",
  47,
  "E_KOKW RLXP[ RLNPK RLMLY RMYMM RNLNZ ROZOL RPKP[ RQ[QK RRKR[ RS[SK RT[XX RTKT[ RTKXN RUZUL RVLVZ RWYWM RXMXY RYWYO RPKTKXMZQZUXYT[P[LYJUJQLMPK",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RKOKW RLYLM RMMMY RNZNL ROLOZ RP[LX RP[PK RLN RQKQ[ RR[P[LYJUJQLMPKRKR[",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RYWYO RXMXY RWYWM RVLVZ RUZUL RTKXN RTKT[ RXX RS[SK RRKTKXMZQZUXYT[R[RK",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RKOKS RLMLS RMSMM RNLNS ROSOL RPKLN RPKPS RQKQS RRKRS RSKSS RTSTK RXN RULUS RVSVL RWMWS RXMXS RYOYS RJSJQLMPKTKXMZQZSJS",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RYWYS RXYXS RWSWY RVZVS RUSUZ RT[XX RT[TS RS[SS RR[RS RQ[QS RPSP[ RLX ROZOS RNSNZ RMYMS RLYLS RKWKS RZSZUXYT[P[LYJUJSZS",
  "E_SSSK RTKTS RTKXN RUSUL RVLVS RWSWM RXMXS RYSYO RZSRSRK RPKTKXMZQZUXYT[P[LYJUJQLMPK",
  "E_QSQ[ RP[PS RP[LX ROSOZ RNZNS RMSMY RLYLS RKSKW RJSRSR[ RT[P[LYJUJQLMPKTKXMZQZUXYT[ RYWYO RXMXY RWYWM RVLVZ RUZUL RTKXN RTKT[ RXX RS[SK RRKTKXMZQZUXYT[R[RK",
  "E_KOKW RLYLM RMMMY RNZNL ROLOZ RP[LX RP[PK RLN RQKQ[ RR[P[LYJUJQLMPKRKR[",
  "E_YWYO RXMXY RWYWM RVLVZ RUZUL RTKXN RTKT[ RXX RS[SK RRKTKXMZQZUXYT[R[RK",
  "E_FDFb RGbGD RHDHb RIbID RJDJb RKbKD RLbLW RLDLO RMXMb RMNMD RNbNY RNDNM ROZOb ROLOD RPbPZ RPDPL RQZQb RQLQD RRbRZ RRDRL RSZSb RSLSD RTbTZ RTDTL RUZUb RULUD RVbVY RVDVM RWXWb RWNWD RXbXW RXDXO RYbYD RZDZb R[b[D R\\D\\b R]b]D R^D^b R_bEbED_D_b RKTKRLONMQLSLVMXOYRYTXWVYSZQZNYLWKT",
  "E_FRFD RGNIJ RGDGN RHLHD RIDIK RJJJD RJJMG RKDKI RLHLD RMHQF RMDMH RNGND ROPOS RODOG RPSPP RPGPD RQPQS RQDQG RRSRO RRGRD RSPSS RSFWH RSDSG RTSTP RTGTD RUPUS RUDUG RVGVD RWGZJ RWDWH RXHXD RYDYI RZJZD R[J]N R[D[K R\\L\\D R]D]N R^R^D ROQROUQ RNSOPROUPVSNS RFSFRGNIKJJMHQGSGWHZJ[K]N^R^S_S_DEDESFS R^T^b R]X[\\ R]b]X R\\Z\\b R[b[[ RZ\\Zb RZ\\W_ RYbY] RX^Xb RW^S` RWbW^ RV_Vb RUVUS RUbU_ RTSTV RT_Tb RSVSS RSbS_ RRSRW RR_Rb RQVQS RQ`M^ RQbQ_ RPSPV RP_Pb ROVOS RObO_ RN_Nb RM_J\\ RMbM^ RL^Lb RKbK] RJ\\Jb RI\\GX RIbI[ RHZHb RGbGX RFTFb RUURWOU RVSUVRWOVNSVS R^S^T]X[[Z\\W^S_Q_M^J\\I[GXFTFSESEb_b_S^S",
  "E_FRFD RGNIJ RGDGN RHLHD RIDIK RJJJD RJJMG RKDKI RLHLD RMHQF RMDMH RNGND ROPOS RODOG RPSPP RPGPD RQPQS RQDQG RRSRO RRGRD RSPSS RSFWH RSDSG RTSTP RTGTD RUPUS RUDUG RVGVD RWGZJ RWDWH RXHXD RYDYI RZJZD R[J]N R[D[K R\\L\\D R]D]N R^R^D ROQROUQ RNSOPROUPVSNS RFSFRGNIKJJMHQGSGWHZJ[K]N^R^S_S_DEDESFS",
  "E_^T^b R]X[\\ R]b]X R\\Z\\b R[b[[ RZ\\Zb RZ\\W_ RYbY] RX^Xb RW^S` RWbW^ RV_Vb RUVUS RUbU_ RTSTV RT_Tb RSVSS RSbS_ RRSRW RR_Rb RQVQS RQ`M^ RQbQ_ RPSPV RP_Pb ROVOS RObO_ RN_Nb RM_J\\ RMbM^ RL^Lb RKbK] RJ\\Jb RI\\GX RIbI[ RHZHb RGbGX RFTFb RUURWOU RVSUVRWOVNSVS R^S^T]X[[Z\\W^S_Q_M^J\\I[GXFTFSESEb_b_S^S",
  "E_JSJQLMPKRK",
  "E_ZSZQXMTKRK",
  "E_ZSZUXYT[R[",
  "E_JSJULYP[R[",
  "E_JSJQLMPKTKXMZQZS",
  "E_ZSZUXYT[P[LYJUJS",
  "E_KZK[ RLYL[ RMXM[ RNWN[ ROVO[ RPUP[ RQTQ[ RRSR[ RSRS[ RTQT[ RUPU[ RVOV[ RWNW[ RXMX[ RYLY[ RZ[ZKJ[Z[",
  "E_YZY[ RXYX[ RWXW[ RVWV[ RUVU[ RTUT[ RSTS[ RRSR[ RQRQ[ RPQP[ ROPO[ RNON[ RMNM[ RLML[ RKLK[ RJ[JKZ[J[",
  "E_YLYK RXMXK RWNWK RVOVK RUPUK RTQTK RSRSK RRSRK RQTQK RPUPK ROVOK RNWNK RMXMK RLYLK RKZKK RJKJ[ZKJK",
  "E_KLKK RLMLK RMNMK RNONK ROPOK RPQPK RQRQK RRSRK RSTSK RTUTK RUVUK RVWVK RWXWK RXYXK RYZYK RZKZ[JKZK",
  "E_PQRPTQUSTURVPUOSPQ",
  "E_JKZKZ[J[JK RK[KK RLKL[ RM[MK RNKN[ RO[OK RPKP[ RQ[QK RJ[JKRKR[J[",
  "E_JKZKZ[J[JK RYKY[ RX[XK RWKW[ RV[VK RUKU[ RT[TK RSKS[ RZKZ[R[RKZK",
  "E_JKZKZ[J[JK RYLYK RXMXK RWNWK RVOVK RUPUK RTQTK RSRSK RRSRK RQTQK RPUPK ROVOK RNWNK RMXMK RLYLK RKZKK RJKJ[ZKJK",
  "E_JKZKZ[J[JK RKZK[ RLYL[ RMXM[ RNWN[ ROVO[ RPUP[ RQTQ[ RRSR[ RSRS[ RTQT[ RUPU[ RVOV[ RWNW[ RXMX[ RYLY[ RZ[ZKJ[Z[",
  "E_JKZKZ[J[JK RR[RK",
  "E_RK[[I[RK RRUQVRWSVRURW",
  "E_J[RL RJZJ[ RKXK[ RLVL[ RMTM[ RNSN[ ROQO[ RPOP[ RQMQ[ RRKR[ RRK[[I[RK",
  "E_Z[RL RZZZ[ RYXY[ RXVX[ RWTW[ RVSV[ RUQU[ RTOT[ RSMS[ RRKR[ RRKI[[[RK",
  "C`OFTFXHZJ\\N\\SZWXYT[O[KYIWGSGNIJKHOF",
  "E_JKZKZ[J[JK RRKRSJS",
  "E_JKZKZ[J[JK RR[RSJS",
  "E_JKZKZ[J[JK RR[RSZS",
  "E_JKZKZ[J[JK RRKRSZS",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RRKRSJS",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RR[RSJS",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RR[RSZS",
  "E_PKTKXMZQZUXYT[P[LYJUJQLMPK RRKRSZS",
  "E_JKJ[ZKJK",
  "E_ZKZ[JKZK",
  "E_J[JKZ[J[",
  "E_JKZKZ[J[JK",
  "E_KKK[ RL[LK RMKM[ RN[NK ROKO[ RP[PK RQKQ[ RR[RK RSKS[ RT[TK RUKU[ RV[VK RWKW[ RX[XK RYKY[ RJKZKZ[J[JK",
  "E_OVOPUPUVOV",
  "E_PPPV RQVQP RRPRV RSVSP RTPTV ROVOPUPUVOV",
  "E_Z[ZKJ[Z[",
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  48,
  "PfUUYZ",
  "PfWTYT[V[XYZWZUXUVWT",
  "PfZKXS R^K\\S",
  "PfYFUISMSQUUZXZUXTXRZQ[R[L]N^L^FaIcMcQaU\\X",
  "PfZJYMVQ RYM`M\\T RZR]V",
  "PfbHTWWK^R",
  "PfWG_GcMcS_XWXSSSMWG",
  "PfaD[OaZ",
  "PfUD[OUZ",
  "PfaD[OaZ R^DXO^Z",
  "PfUD[OUZ RXD^OXZ",
  "PfbD^D^R",
  "PfT[X[XO",
  "PfbDbH^H^PZPZDbD",
  "PfT[TWYWYO]O][T[",
  "Pf^DbDaIaOaUbZ^Z^D",
  "PfTDXDX[T[UVUITD",
  "PfUIaI RUNaN R[N[Y",
  "PfUJaJaNUNUJ RURaRaVUVUR",
  "PfbD_H_VbZ",
  "PfTDWHWVTZ",
  "Pf\\DbDaIaOaUbZ\\Z\\D",
  "PfTDZDZ[T[UVUITD",
  "PfbD]F]XbZ R`E`Y",
  "PfTDYFYXTZ RVEVY",
  "PfbD]D][b[ R`D`[",
  "PfTDYDY[T[ RVDV[",
  "PfTOXL^RbO",
  "Pf^EbK RYE]K",
  "PfWDTJ R[DXJ",
  "PfXTTY R]TYY",
  "PfWI_I RWL_L R[L[S RWSXU^U_S RVNXNYPXRVRUPVN R^N`NaP`R^R]P^N RTNRNRSTSVX`XbSdSdNbN",
  "Pf[F[Y",
  "PfXJXU R]F]X",
  "PfVHVX R[J[V R`G`X",
  "PfaK^SUZ RWOaV",
  "PfZHVN]O_R_U]XYXWTWR_M",
  "Pf[M[P RTPbP",
  "Pf[J[M RTMbM RTQbQ",
  "Pf[I[L RTLbL RTPbP RTTbT",
  "PfXLWOTR RWObO R`O_VV[ RVQ[S_Y",
  "PfT\\W\\Y^YaWcTcRaR^T\\",
  "PfTAWAYCYFWHTHRFRCTA",
  "Pf_AbAdCdFbH_H]F]C_A",
  "Pf_\\b\\d^dabc_c]a]^_\\",
  "PfgOjOlQlTjVgVeTeQgO",
  "PfgKjKlMlPjRgRePeMgK RgTjTlVlYj[g[eYeVgT",
  "PfSQVMYQ\\M_QbM",
  "Pf]DWP]Z",
  "Pf]I`L R`HcK R]DWP]Z",
  "Pf_GWY",
  "Pf_MaP RbMdP R_GWY",
  "PfVH_X",
  "PfWG_GcMcS_XWXSSSMWG RWK_K RWO_O R[O[U",
  "PfUFZY R[FUY R\\FaY RaF\\Y",
  "PfULaL R[E[Y",
  "PfTLbL RXEXY R^E^Y",
  "PfTNbN RWGWVUY R[I[V R_H_Y",
  "PfXI^N\\O RXP^U",
  "PfUJaJaWUWUJ RaJUW",
  "PfTLWHZM]JbW",
  "PfTIVI RXIZI R\\I^I R`IbI RbK RbMbO RbQbS RbUbW R`W R^W\\W RZWXW RVWTWTU RTSTQ RTOTM RTKTI RWM[K]N`L RWQ_Q RWT_T R\\PYV",
  "PfUHaHaYUYUH R_JWW RWJ_W",
  48,
  "PfVO]O RYLYTZY R\\QXYWYVXVUZR^R`U`W]Z",
  "PfTI^H RYEXPZY R]LZUVZTUXP^NaRaX][",
  "PfVPVWX[ZX R]Q`W",
  "Pf^J`NaS RTHTOUTWZZT",
  "PfZJ]L RWO]N_Q^VZ[",
  "PfXD]F RUM\\J_M_S]XXZ",
  "PfZN]P RXR^RX[ R[W]W][`[",
  "PfYE]H RWL^KV[ RYU]R]Z`Z",
  "PfUQ[Q RXNX[UYUWZT^T`W`Y[[ R]O`R",
  "PfTJ[I RWEWYTWTSZP^QaS`X[Y R^HaL",
  "PfSLZK\\OZZWY RXDTZ R]IaQ",
  "PfSLZK\\OZZWX RXDTY R]H`Q R`JbM RcIeL",
  "PfVI^G RUNaK RYD]SZS RVTVWXY\\Z",
  "PfVI^G RUNaK RYD]SZS RVTVWXY\\Z R_DaG RbCdF",
  "Pf]EXO]Z",
  "Pf]EXO]Z R_IaL RbHdK",
  "PfZLaL RVDUKURUVVYXS R^E_M_S^W\\Z",
  "PfZLaL RVDUKURUVVYXS R^E_M_S^W\\Z RaEcH RdDfG",
  "PfWG^G[J RWPUUWZ`Z",
  "PfWG^G[J RWPUUWZ`Z R`DbG RcCeF",
  "PfTK`I RYE_R[Q RVRVVXY]Z",
  "PfTK`I RYE_R[Q RVRVVXY]Z R_DaG RbCdF",
  "PfWEWVXYZ[][`YaU",
  "PfWEWVXYZ[][`YaU R\\L^O R_KaN",
  "PfSJaJ R]E]S\\WX[ R\\OZMYMWPWRYSZS\\Q",
  "PfSJaJ R]E]S\\WX[ R\\OZMYMWPWRYSZS\\Q R`DbG RcCeF",
  "PfTMbL R^E^S\\R RWGWZ`Z",
  "PfTMbL R^E^S\\R RWGWZ`Z R`EbH RcDeG",
  "PfWF_EXM RTNaL R_M[PYRYU[X^Z",
  "PfWF_EXM RTNaL R_M[PYRYU[X^Z RaDcG RdCfF",
  "PfTI[I RYDTY RZN`N RYSZW\\YaY",
  "PfTI[I RYDTY RZN`N RYT[YaY R_GaJ RbFdI",
  "PfTI^I RXDUSYO]O_R_V\\YX[",
  "PfTI^I RXDUSYO]O_R_V\\YX[ R^E`H RaDcG",
  "PfTO]M`NaR_UYX",
  "PfSL]I`JaMaP`S]VWX",
  "PfSL]I`JaMaP`S]VWX R`EbH RcDeG",
  "PfTIaG R_H[KYPYV[Y^Z",
  "PfTIaG R_H[KYPYV[Y^Z R`CbF RcBeE",
  "Pf_KWQUSUWWZ_Z RWDXIZN",
  "Pf_KWQUSUWWZ_Z RWDXIZN R_GaJ RbFdI",
  "PfTIZI RXDTU R_HbL R]L]X[YXXXT[SaX",
  "PfZHaH RUDTLTRUYWR RZSZW[XaX",
  "PfUGXW R[EXTUXSUTQWK]JaNaV^Z\\ZZW\\TbY",
  "PfWEWZ RTJWJWK RSVZK^IaJbNaU^Y\\YZXZU]TbX",
  "Pf[GWWTTTLVH[F_GbLbRaV\\Y",
  "PfYIaI R^E^YYXYT\\SaW RUETKTQUYVR",
  "PfYIaI R^E^YYXYT\\SaW RUETKTQUYVR R`EbH RcDeG",
  "PfYIaI R^E^YYXYT\\SaW RUETKTQUYVR RbDcDdEdFcGbGaFaEbD",
  "PfSKYGUNUTVXXZ[Y\\W]S^M]GbO",
  "PfSKYGUNUTVXXZ[Y\\W]S^M]GbO R`EbH RcDeG",
  "PfSKYGUNUTVXXZ[Y\\W]S^M]GbO RbEcEdFdGcHbHaGaFbE",
  "PfYE]H RZK[Q]U\\YYYWW RVPTX R_QaW",
  "PfYE]H RZK[Q]U\\YYYWW RVPTX R_QaW R_DaG RbCdF",
  "PfYE]H RZK[Q]U\\YYYWW RVPTX R_QaW R`DaDbEbFaG`G_F_E`D",
  "PfTRYKbS",
  "Pf^J`M RaIcL RTRYKbS",
  "Pf_I`IaJaK`L_L^K^J_I RTRYKbS",
  "PfYF`F RYL`L R^F^ZZYZW\\UbX RUETKTQUZWS",
  "PfYF`F RYL`L R^F^[ZYZW\\UbX RUETKTQUZWS RaCcF RdBfE",
  "PfYF`F RYL`L R^F^[ZYZW\\UbX RUETKTQUZWS RcCdCeDeEdFcFbEbDcC",
  "PfTH`H RVM^M R[D[YXYUWVUZT`W",
  "PfVG\\GZNVXTUTRWP[PbT R_K_Q^U[Y",
  "PfSHYH RWEVVXZ^Z_V_Q RVRUTTTSRSPTNUNVP R]IaN",
  "PfUHYX R[FYVVZSVSRWM[K_MbRaW]Z",
  "PfYDXVYZ[[^[`ZaV`P RTI\\I RUO\\O",
  "PfUR]N`O`Q_S\\T RVL[[ RYK[M",
  "PfSO_KaLbP_S\\S RUG[[ RYE\\H",
  "PfTLTVWP\\MaQaV]YYV R]J]R[[",
  "PfULUXXP[M_MbPbU_W\\WZU R]J]Y[[",
  "Pf[N[ZVYVVYU`X R[Q_Q",
  "Pf[E[[WZUXUVWTaY R[K`J",
  "PfYE]H RXIVUYQ]P`S_XY[",
  "Pf^E^R]VYZ RWEVJVNWQYN",
  "PfWF_EVS[O`OaRaW][Y[XWZU^Y",
  "PfWEWZ RTJXIWJ RSV\\I_I`L_S_YbU",
  "PfXG^FWT[O`OaRaW^YZZ",
  "PfWIWZ RULXLWN RUU[M^MaNaT_W[Y",
  "PfWEWZ RTKXJWL RSVYN[K_KaMbQ`U[Y",
  "PfWG]FWZUUVQZM^NaQaX][ZY[V_X",
  "PfXE^EVN R\\K`M`QZTWRXP[QTY RVWXW[Z R]W_WaY",
  "PfUH^H RZDUSYM[O\\U R`NWUWXZ[_[",
  "Pf[EU[ZQ\\Q^[_[bV",
  "PfXD]F RUM\\J_M_S]XXZ R`FbI RcEeH",
  "PfUO\\N]P\\YYW RYJUY R^LaQ",
  "PfYP`O RUKTQTUVZWW R]L]V\\X[[",
  48,
  48,
  "Pf^E`H RaDcG",
  "PfaDbDcEcFbGaG`F`EaD",
  "PfSEUH RVDXG",
  "PfTDUDVEVFUGTGSFSETD",
  "PfYI`P\\R",
  "PfYI`P\\R R^G`J RaFcI",
  "PfZJ`J R[EUW RXP^P`S_X\\[YZ",
  "PfTLbL RTTbT",
  "PfVK`K_N]Q R[N[RZUXX",
  "PfTGbGaI_L\\N RZJZQZSYVW[",
  "Pf[P[Z R^J\\NYQVS",
  "Pf[L[[ R`E^H[LWOTQ",
  "PfZHZL RVOVL_L_O^S]U[WXY",
  "Pf[D[H RUOUHaH`N_Q]U[XWZ",
  "PfWL_L R[L[W RVW`W",
  "PfUIaI RTWbW R[I[W",
  "PfWO`O R]K]Z[Y R\\O[RYUVX",
  "PfUKbK R^D^Z[Y R]K[PXSTW",
  "PfUJaJ`Y]W RZCZJZOYSWVUY",
  "PfUJaJ`Y]W RZCZJZOYSWVUY R_EaH RaCcF",
  "PfVL^J RUSaP RYD]Z",
  "Pf]E_G R`DbF RVL^J RUSaP RYD]Z",
  "PfZDYIWLUP RZH`H`L_P]T[WWZ",
  "PfZDYIWLUO RZGaG`L_P]T[WWZ R`DbF RcCeE",
  "PfWKbK RXDWHUMTP R]K]P\\SZVWZ",
  "PfWKbK RXDWHUMTQ R]K]P\\SZVWZ R^G`I RaFcH",
  "PfUIaIaWUW",
  "Pf`FbH RcEeG RUIaIaWUW",
  "PfTKbK RWEWR R_D_K_O^S]U[XYZ",
  "PfTKbK RWEWR R_D_K_O^S]U[XYZ RaDbF RdCeE",
  "PfWFZI RULXO RUYZW]U_SbK",
  "PfWFZI RULXO RUYZW]U_SbK R_GaI RbFdH",
  "PfUF^F]L[PYSWVTY R[Q]T`Y",
  "PfUF^F]L[OYSWVTY R[Q]T`Y R`EbG RcDeF",
  "PfULbJ^R RYEYXaX",
  "Pf_EaG RbDdF RULbJ^R RYDYXaX",
  "PfUFWL R`F`L_P^S\\VWY",
  "PfaG`L_P^T\\WXZ RaDcF RdCfE RUGWM",
  "PfXL]R RYDXHWLUP RYH`H_L^P]T[WXZ",
  "PfXL]R RYDXHWLUP RYH`H_L^P]T[WXZ R`EbG RcDeF",
  "PfTNbN R_E]FZGVH R\\G\\M[QZUYWVZ",
  "PfTNbN R_E]FZGVH R\\G\\M[QZUYWWZ R`DbF RcCeE",
  "PfULWQ RZK[P R`L`Q_T\\WYY",
  "PfUGWN RYF[L R`G`M_Q]U[WXY",
  "PfUGWN RYF[L R`G`M_Q]U[WXY RaEcG RdDfF",
  "PfWG_G RTMbM R[M[RYVVZ",
  "Pf`EbG RcDeF RWG_G RTMbM R[M[RYVVZ",
  "Pf[D[Z R[MaR",
  "Pf_KaM RbJdL R[D[Z R[MaR",
  "PfTLbL R[D[K[QZTXWVZ",
  "PfUKaK RSWcW",
  "PfXM_W RWF`F_L^P\\UZWVZ",
  "PfYD]G R[P[[ R]QaU RVH`H^L\\OYRTU",
  "Pf_F^L]QZUVY",
  "Pf^JbV RYJXOVSTV",
  "Pf^JbV RYJXOVSTV R_HaJ RbGdI",
  "Pf^JbV RYJXOVSTV R`GaGbHbIaJ`J_I_H`G",
  "PfUFUYaY R`J\\MYNVO",
  "PfUFUYaY R`J\\MYNVO R`HbJ RcGeI",
  "PfUFUYaY R`J\\MYNVO RaFbFcGcHbIaI`H`GaF",
  "PfUH`H`M_R]UZWVY",
  "PfUH`H`M_R]UZWVY RaFcH RdEfG",
  "PfUH`H`M_R]UZWVY RbEcEdFdGcHbHaGaFbE",
  "PfTRYJbV",
  "Pf]K_M R`JbL RTRYJbV",
  "Pf_K`KaLaM`N_N^M^L_K RTRYJbV",
  "PfUKaK R[E[ZXY R^OaW RWOVRUTTW",
  "PfUKaK R[E[ZXY R^OaW RWOVRUTTW R`GbI RcFeH",
  "PfUKaK R[E[ZXY R^OaW RWOVRUTTW RaFbFcGcHbIaI`H`GaF",
  "PfTJaJ_N]Q[S RWPZS[U]X",
  "PfWFaJ RWM_P RUT`Y",
  "Pf[FUY_W R]PaZ",
  "Pf`E_J]OZSXUTX RXKZM]Q`U",
  "PfVG`G RSOcO RZGZY`Y",
  "PfUOaL^R RXI[Z",
  "PfXE[Z RTMaI`L_O^Q",
  "PfXL^L^V RVVaV",
  "PfVI`I_W RSWcW",
  "PfWL_L_XWX RWR_R",
  "PfUHaHaXUX RUPaP",
  "PfVG`G RTLaLaQ_T\\WXZ",
  "PfXEXP R_E_M_Q]U\\WYZ",
  "PfWGWOVSUVTY R[E[Y]W_TaP",
  "PfWEWX[W^U`SbO",
  "PfUHUV RUHaHaVUV",
  "PfVPVJ`J_P]UYZ",
  "PfUGUN RaG`M_Q^U\\XYZ RUGaG",
  "PfWJbJ RWJWS RSScS R]D]Z",
  "PfVIaI]P R[L[W RSWcW",
  "PfVM`M RUF`F`L`O_S]VZXVZ",
  "PfUHYL RUXZW]T_QaJ",
  "Pf[D[H RUOUHaH`N_Q]U[XWZ RaEcG RdDfF",
  "PfWM_M^Y\\X R[IZNYSWX",
  "PfYMaM RYIXMWPUS R_M^Q]T\\WZZ",
  "PfaEcG RdDfF RUGUN RaG`N`Q^U\\WYZ RUGaG",
  "Pf`GbI RcFeH RWJbJ RWJWS RSScS R]D]Z",
  "Pf`FbH RcEeG RVIaI]P R[L[W RSWcW",
  "PfVM`M RUF`F`L`O_S]VZXVZ RaEcG RdDfF",
  "PfZP\\P]Q]S\\TZTYSYQZP",
  "PfSPcP",
  "PfWK^U",
  "Pf\\M^O R_KaM RWK^U",
  "PfVF`F`Y",
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  23,
  "PoROlO",
  "PoRFlF RX[`[ R`F`[",
  "PoRFlF R^[e[ RZFVQ RWNiNfZ",
  "Po\\D\\[j[jW RSOkK",
  "PoR[l[ R_D_[",
  "PoRFlF R_F_[",
  "PoRGlG R[UU[ R^LYW R_G\\T",
  "PoRFlF R\\F[PXVT[ R\\NiMiTg[`[",
  "PoRIlI RWLZS^WcYj[ RbDbLaT\\XYZS[",
  "PoTFjF RVPhP RR[l[",
  "Po^MjM RR[l[ R^D^[",
  "PoRElE R^E^[ R^KjQ",
  "PoSGlG RfFf[ RXVR[ RYFYPXV",
  "PoRElE R`H`[ RaGXPRS RaLiOlS",
  "PoYHiH RRTlT R\\[d[ RYCWNgNeZ",
  "PoRElE RURjR Rb[h[ RUJUU R_E_R R_KkKjRi[",
  "PoRElE R_KjK Rb[i[ R_E_P RUQlQi[ RVITR",
  "PoROlO RR[l[ R[FZNX[ RUFgFf[",
  "PoaXhX RR[l[ R`PcT RXUSW R^NVV RVK`P RaH^O RTFkFkNiX",
  "PoTGjG RRLlL ReS`X RYQhQbW R^C\\JXQ RYWeZ",
  "PoWLgL RWTgT RR[l[ RWEW[ RWEgEg[",
  "PoSFkF RR[l[ R`I`Y RcMfOkS RaF`IXQRS",
  "PoRJlJ R_RgR RWYkY RWDW[ R_C_T RgDgT",
  "PoRKlK RWYgY RWCW[ R_C_Y RgCg[",
  "PoWNkN RR[l[ RWGW[ RdNd[ RhEWG",
  "PoRElE Re[j[ RSKS[ RSKkKk[ R_F^PZUVV R^NgV",
  "PoR[l[ R[D[[ RcDc[ RTKXS RjKfS",
  "PoR[l[ RhTlX RaT\\X RYL\\O^T ReMiV RXOTW RcN_W RdHgS RYEWS RdDbR",
  "PoRGlG RUPjP R[[`[ R`K`[ ReSlY RYKUO RXTRZ R\\CYL",
  "Po`VkV RTV]V RR[l[ RkJgN RbJ`NhN`V R]J\\N RVKTO[OTV RZDVM RfDbL",
  "PoYX_X RS[k[ R_J_X RVEgEdG_J RRL[LXQSV RjJgMbN R`JbOgTlV",
  "PoSEkE RUJiJ RRPlP RZZjZ RXZhZ RRZeZ R_E_P ReTl[ R[PWZ"
];

// src/hurt/kicanvas/kicad/text/stroke-font.ts
var StrokeFont = class _StrokeFont extends Font3 {
  static {
    __name(this, "StrokeFont");
  }
  static {
    this.overbar_position_factor = 1.4;
  }
  static {
    this.underline_position_factor = -0.16;
  }
  static {
    this.font_scale = 1 / 21;
  }
  static {
    this.font_offset = -10;
  }
  static default() {
    if (!this.instance) {
      this.instance = new _StrokeFont();
    }
    return this.instance;
  }
  /** Glyph data loaded from newstroke */
  #glyphs = /* @__PURE__ */ new Map();
  #shared_glyphs = [];
  constructor() {
    super("stroke");
    this.#load();
  }
  /**
   * Parses and prepares Newstroke for rendering.
   */
  #load() {
    for (const glyph_data2 of shared_glyphs) {
      this.#shared_glyphs.push(decode_glyph(glyph_data2));
    }
    for (let i = 0; i < 256; i++) {
      this.#load_glyph(i);
    }
  }
  #load_glyph(idx) {
    const data = glyph_data[idx];
    if (is_string(data)) {
      this.#glyphs.set(idx, decode_glyph(data));
    } else if (is_number(data)) {
      const glyph = this.#shared_glyphs[data];
      this.#glyphs.set(idx, glyph);
    } else {
      throw new Error(`Invalid glyph data for glyph ${idx}: ${data}`);
    }
    glyph_data[idx] = void 0;
  }
  /** Get a glyph for a specific character. */
  get_glyph(c) {
    const glyph_index = ord(c) - ord(" ");
    if (glyph_index < 0 || glyph_index > glyph_data.length) {
      return this.get_glyph("?");
    }
    if (!this.#glyphs.has(glyph_index)) {
      this.#load_glyph(glyph_index);
    }
    return this.#glyphs.get(glyph_index);
  }
  get_line_extents(text, size, thickness, bold, italic) {
    const extents = super.get_line_extents(
      text,
      size,
      thickness,
      bold,
      italic
    );
    const padding = thickness * 1.25 * 2;
    extents.x += padding;
    extents.y += padding;
    return extents;
  }
  compute_underline_vertical_position(glyph_height) {
    return glyph_height * _StrokeFont.underline_position_factor;
  }
  compute_overbar_vertical_position(glyph_height) {
    return glyph_height * _StrokeFont.overbar_position_factor;
  }
  get_interline(glyph_height, line_spacing = 1) {
    return glyph_height * line_spacing * _StrokeFont.interline_pitch_ratio;
  }
  get_text_as_glyphs(text, size, position, angle, mirror2, origin, style) {
    const space_width = 0.6;
    const inter_char = 0.2;
    const tab_width = 4 * 0.82;
    const super_sub_size_multiplier = 0.7;
    const super_height_offset = 0.5;
    const sub_height_offset = 0.3;
    const glyphs = [];
    const cursor = position.copy();
    let glyph_size = size.copy();
    const tilt = style.italic ? _StrokeFont.italic_tilt : 0;
    if (style.subscript || style.superscript) {
      glyph_size = glyph_size.multiply(super_sub_size_multiplier);
      if (style.subscript) {
        cursor.y += glyph_size.y * sub_height_offset;
      } else {
        cursor.y -= glyph_size.y * super_height_offset;
      }
    }
    for (const c of text) {
      switch (c) {
        case "	":
          {
            const char_tab_width = Math.round(
              glyph_size.x * tab_width
            );
            const current_intrusion = (cursor.x - origin.x) % char_tab_width;
            cursor.x += char_tab_width - current_intrusion;
          }
          break;
        case " ":
          cursor.x += Math.round(glyph_size.x * space_width);
          break;
        default:
          {
            const source = this.get_glyph(c);
            const extents = source.bbox.end.multiply(glyph_size);
            glyphs.push(
              source.transform(
                glyph_size,
                cursor,
                tilt,
                angle,
                mirror2,
                origin
              )
            );
            if (tilt) {
              extents.x -= extents.y * tilt;
            }
            cursor.x += Math.round(extents.x);
          }
          break;
      }
    }
    let has_bar = false;
    const bar_offset = new Vec2(0, 0);
    const bar_trim = glyph_size.x * 0.1;
    if (style.overbar) {
      has_bar = true;
      bar_offset.y = this.compute_overbar_vertical_position(glyph_size.y);
    } else if (style.underline) {
      has_bar = true;
      bar_offset.y = this.compute_underline_vertical_position(
        glyph_size.y
      );
    }
    if (has_bar) {
      if (style.italic) {
        bar_offset.x = bar_offset.y * _StrokeFont.italic_tilt;
      }
      const bar_start = new Vec2(
        position.x + bar_offset.x + bar_trim,
        cursor.y - bar_offset.y
      );
      const bar_end = new Vec2(
        cursor.x + bar_offset.x - bar_trim,
        cursor.y - bar_offset.y
      );
      const bar_glyph = new StrokeGlyph(
        [[bar_start, bar_end]],
        BBox.from_points([bar_start, bar_end])
      );
      glyphs.push(
        bar_glyph.transform(
          new Vec2(1, 1),
          new Vec2(0, 0),
          0,
          angle,
          mirror2,
          origin
        )
      );
    }
    const bbox = new BBox();
    bbox.start = position;
    bbox.end = new Vec2(
      cursor.x + bar_offset.x - Math.round(glyph_size.x * inter_char),
      cursor.y + Math.max(
        glyph_size.y,
        bar_offset.y * _StrokeFont.overbar_position_factor
      )
    );
    return {
      bbox,
      glyphs,
      cursor: new Vec2(cursor.x, position.y)
    };
  }
};
function ord(c) {
  return c.charCodeAt(0);
}
__name(ord, "ord");
function decode_coord_val(c) {
  return ord(c) - ord("R");
}
__name(decode_coord_val, "decode_coord_val");
function decode_coord(c) {
  return [decode_coord_val(c[0]), decode_coord_val(c[1])];
}
__name(decode_coord, "decode_coord");
function decode_glyph(glyph_data2) {
  let start_x = 0;
  let end_x = 0;
  let width = 0;
  let min_y = 0;
  let max_y = 0;
  const strokes = [];
  let points = null;
  for (let i = 0; i < glyph_data2.length; i += 2) {
    const coord_raw = [
      glyph_data2[i],
      glyph_data2[i + 1]
    ];
    const coord = decode_coord(coord_raw);
    if (i < 2) {
      start_x = coord[0] * StrokeFont.font_scale;
      end_x = coord[1] * StrokeFont.font_scale;
      width = end_x - start_x;
    } else if (coord_raw[0] == " " && coord_raw[1] == "R") {
      points = null;
    } else {
      const point = new Vec2(
        coord[0] * StrokeFont.font_scale - start_x,
        (coord[1] + StrokeFont.font_offset) * StrokeFont.font_scale
      );
      if (points == null) {
        points = [];
        strokes.push(points);
      }
      min_y = Math.min(min_y, point.y);
      max_y = Math.max(max_y, point.y);
      points.push(point);
    }
  }
  const bb = new BBox(0, min_y, width, max_y - min_y);
  const glyph = new StrokeGlyph(strokes, bb);
  return glyph;
}
__name(decode_glyph, "decode_glyph");

// src/hurt/kicanvas/kicad/text/eda-text.ts
var EDAText = class {
  constructor(text) {
    this.text_pos = new Vec2(0, 0);
    this.attributes = new TextAttributes();
    this.text = text;
  }
  static {
    __name(this, "EDAText");
  }
  /**
   * Apply "effects" parsed from schematic or board files.
   *
   * KiCad uses Effects to encapsulate all of the various text
   * options, this translates it into TextAttributes used by Font.
   */
  apply_effects(effects) {
    this.attributes.h_align = effects.justify.horizontal;
    this.attributes.v_align = effects.justify.vertical;
    this.attributes.mirrored = effects.justify.mirror;
    this.attributes.italic = effects.font.italic;
    this.attributes.bold = effects.font.bold;
    this.attributes.size.set(effects.font.size.multiply(1e4));
    this.attributes.stroke_width = (effects.font.thickness ?? 0) * 1e4;
    this.attributes.stroke_width = this.get_effective_text_thickness(1588);
    this.attributes.color = effects.font.color;
  }
  /**
   * Apply "at" parsed from schematic or board files.
   *
   * KiCad uses At to encapsulate both position and rotation. How this is
   * actually applied various based on the actual text item.
   */
  apply_at(at) {
    this.text_pos = at.position.multiply(1e4);
    this.text_angle = Angle.from_degrees(at.rotation);
  }
  /** The processed text that will be used for rendering */
  get shown_text() {
    return this.text;
  }
  /** Effective text width selected either the text thickness specified in
   * attributes if it's a valid value or the given default value. */
  get_effective_text_thickness(default_thickness) {
    let thickness = this.text_thickness;
    if (thickness < 1) {
      thickness = default_thickness ?? 0;
      if (this.bold) {
        thickness = get_bold_thickness(this.text_width);
      } else if (thickness <= 1) {
        thickness = get_normal_thickness(this.text_width);
      }
    }
    thickness = clamp_thickness(thickness, this.text_width, true);
    return thickness;
  }
  // Aliases for attributes
  get text_angle() {
    return this.attributes.angle;
  }
  set text_angle(a) {
    this.attributes.angle = a;
  }
  get italic() {
    return this.attributes.italic;
  }
  get bold() {
    return this.attributes.bold;
  }
  get visible() {
    return this.attributes.visible;
  }
  get mirrored() {
    return this.attributes.mirrored;
  }
  get multiline() {
    return this.attributes.multiline;
  }
  get h_align() {
    return this.attributes.h_align;
  }
  set h_align(v) {
    this.attributes.h_align = v;
  }
  get v_align() {
    return this.attributes.v_align;
  }
  set v_align(v) {
    this.attributes.v_align = v;
  }
  get line_spacing() {
    return this.attributes.line_spacing;
  }
  get text_size() {
    return this.attributes.size;
  }
  get text_width() {
    return this.attributes.size.x;
  }
  get text_height() {
    return this.attributes.size.y;
  }
  get text_color() {
    return this.attributes.color;
  }
  get keep_upright() {
    return this.attributes.keep_upright;
  }
  get text_thickness() {
    return this.attributes.stroke_width;
  }
  /**
   * Get the bounding box for a line or lines of text.
   *
   * Used by .bounding_box in LibText and SchField.
   *
   * Note: text is always treated as non-rotated.
   *
   * @param line - which line to measure, if null all lines are measured.
   * @param invert_y - inverts the y axis when calculating the bbox. Used
   *                   by eeschema for symbol text items.
   */
  get_text_box(line, invert_y) {
    const pos = this.text_pos.copy();
    const bbox = new BBox(0, 0, 0, 0);
    let strings = [];
    let text = this.shown_text;
    const thickness = this.get_effective_text_thickness();
    if (this.multiline) {
      strings = text.split("\n");
      if (strings.length) {
        if (line != void 0 && line < strings.length) {
          text = strings[line];
        } else {
          text = strings[0];
        }
      }
    }
    const font = StrokeFont.default();
    const font_size = this.text_size.copy();
    const bold = this.bold;
    const italic = this.italic;
    let extents = font.get_line_extents(
      text,
      font_size,
      thickness,
      bold,
      italic
    );
    let overbar_offset = 0;
    const text_size = extents.copy();
    if (this.multiline && line && line < strings.length) {
      pos.y -= Math.round(line * font.get_interline(font_size.y));
    }
    if (text.includes("~{")) {
      overbar_offset = extents.y / 14;
    }
    if (invert_y) {
      pos.y = -pos.y;
    }
    bbox.start = pos;
    if (this.multiline && !line && strings.length) {
      for (const line2 of strings.slice(1)) {
        extents = font.get_line_extents(
          line2,
          font_size,
          thickness,
          bold,
          italic
        );
        text_size.x = Math.max(text_size.x, extents.x);
      }
      text_size.y += Math.round(
        (strings.length - 1) * font.get_interline(font_size.y)
      );
    }
    bbox.w = text_size.x;
    bbox.h = text_size.y;
    const italic_offset = this.italic ? Math.round(font_size.y * Font3.italic_tilt) : 0;
    switch (this.h_align) {
      case "left":
        if (this.mirrored) {
          bbox.x = bbox.x - (bbox.w - italic_offset);
        }
        break;
      case "center":
        bbox.x = bbox.x - (bbox.w - italic_offset) / 2;
        break;
      case "right":
        if (!this.mirrored) {
          bbox.x = bbox.x - (bbox.w - italic_offset);
        }
        break;
    }
    switch (this.v_align) {
      case "top":
        break;
      case "center":
        bbox.y = bbox.y - (bbox.h + overbar_offset) / 2;
        break;
      case "bottom":
        bbox.y = bbox.y - (bbox.h + overbar_offset);
        break;
    }
    return bbox;
  }
};
function get_bold_thickness(text_width) {
  return Math.round(text_width / 5);
}
__name(get_bold_thickness, "get_bold_thickness");
function get_normal_thickness(text_width) {
  return Math.round(text_width / 8);
}
__name(get_normal_thickness, "get_normal_thickness");
function clamp_thickness(thickness, text_width, allow_bold) {
  const max_thickness = Math.round(text_width * (allow_bold ? 0.25 : 0.18));
  return Math.min(thickness, max_thickness);
}
__name(clamp_thickness, "clamp_thickness");

// src/hurt/kicanvas/kicad/text/lib-text.ts
var LibText2 = class extends EDAText {
  static {
    __name(this, "LibText");
  }
  constructor(text) {
    super(text);
  }
  get shown_text() {
    return this.text;
  }
  /**
   * Get world space bounding box
   *
   * Schematic symbols use an "inverted" (bottom to top) Y axis, so this
   * flips the box, rotates it, and flips it back so that it's properly
   * in world space.
   */
  get bounding_box() {
    let bbox = this.get_text_box(void 0, true).mirror_vertical();
    const pos = this.text_pos;
    let start = bbox.start;
    let end = bbox.end;
    const angle = this.text_angle.negative();
    start = angle.rotate_point(start, pos);
    end = angle.rotate_point(end, pos);
    bbox = BBox.from_points([start, end]);
    bbox = bbox.mirror_vertical();
    return bbox;
  }
  /**
   * Returns the center of the text's BBox in world coordinates.
   *
   * This contains the positioning logic KiCad performs in
   * SCH_PAINTER::Draw(LIB_TEXT). It made more sense for it to be here for
   * us.
   */
  get world_pos() {
    const bbox = this.bounding_box;
    const pos = bbox.center;
    if (this.attributes.angle.is_vertical) {
      switch (this.attributes.h_align) {
        case "left":
          pos.y = bbox.y2;
          break;
        case "center":
          pos.y = (bbox.y + bbox.y2) / 2;
          break;
        case "right":
          pos.y = bbox.y;
          break;
      }
    } else {
      switch (this.attributes.h_align) {
        case "left":
          pos.x = bbox.x;
          break;
        case "center":
          pos.x = (bbox.x + bbox.x2) / 2;
          break;
        case "right":
          pos.x = bbox.x2;
          break;
      }
    }
    return pos;
  }
  /**
   * Applies symbol transformation (rotation, position, mirror).
   *
   * Uses the rotate() and mirror_*() methods to properly orient and position
   * symbol text, since KiCad does not directly use a symbol's transformation
   * to orient text. Instead, KiCad deep copies the library symbol then calls
   * rotate() on text items multiple times based on the symbol instance's
   * rotation. This makes it non-trivial to directly set the text's location
   * and orientation, so we adopt their somewhat convoluted method. See
   * KiCad's sch_painter.cpp::orientSymbol.
   */
  apply_symbol_transformations(transforms) {
    for (let i = 0; i < transforms.rotations; i++) {
      this.rotate(new Vec2(0, 0), true);
    }
    if (transforms.mirror_x) {
      this.mirror_vertically(new Vec2(0, 0));
    }
    if (transforms.mirror_y) {
      this.mirror_horizontally(new Vec2(0, 0));
    }
    this.text_pos = this.text_pos.add(
      transforms.position.multiply(new Vec2(1e4, -1e4))
    );
  }
  /**
   * Internal utility method for offsetting the text position based on the
   * horizontal and vertical justification.
   */
  normalize_justification(inverse) {
    let delta = new Vec2(0, 0);
    const bbox = this.get_text_box();
    if (this.text_angle.is_horizontal) {
      if (this.h_align == "left") {
        delta.x = bbox.w / 2;
      } else if (this.h_align == "right") {
        delta.x = -(bbox.w / 2);
      }
      if (this.v_align == "top") {
        delta.y = -(bbox.h / 2);
      } else if (this.v_align == "bottom") {
        delta.y = bbox.h / 2;
      }
    } else {
      if (this.h_align == "left") {
        delta.y = bbox.w / 2;
      } else if (this.h_align == "right") {
        delta.y = -(bbox.w / 2);
      }
      if (this.v_align == "top") {
        delta.x = bbox.h / 2;
      } else if (this.v_align == "bottom") {
        delta.x = -(bbox.h / 2);
      }
    }
    if (inverse) {
      delta = delta.multiply(-1);
    }
    this.text_pos = this.text_pos.add(delta);
  }
  /**
   * Rotate the text
   *
   * KiCad's rotation of LIB_TEXT objects is somewhat convoluted, but
   * essentially the text is moved to the center of its current bounding box,
   * rotated around the center, and then offset from the center of the
   * bounding box based on the text justification.
   */
  rotate(center, ccw = false) {
    this.normalize_justification(false);
    const angle = Angle.from_degrees(ccw ? -90 : 90);
    this.text_pos = angle.rotate_point(this.text_pos, center);
    if (this.text_angle.is_horizontal) {
      this.text_angle.degrees = 90;
    } else {
      this.h_align = swap_values(this.h_align, "left", "right");
      this.v_align = swap_values(this.v_align, "top", "bottom");
      this.text_angle.degrees = 0;
    }
    this.normalize_justification(true);
  }
  /**
   * Mirrors the text horizontally.
   *
   * Deals with reassigning the horizontal justification, as mirroring
   * left aligned text is the same as changing it to right aligned.
   */
  mirror_horizontally(center) {
    this.normalize_justification(false);
    let x = this.text_pos.x;
    x -= center.x;
    x *= -1;
    x += center.x;
    if (this.text_angle.is_horizontal) {
      this.h_align = swap_values(this.h_align, "left", "right");
    } else {
      this.v_align = swap_values(this.v_align, "top", "bottom");
    }
    this.text_pos.x = x;
    this.normalize_justification(true);
  }
  /**
   * Mirrors the text vertically.
   *
   * Deals with reassigning the vertical justification, as mirroring
   * top aligned text is the same as changing it to bottom aligned.
   */
  mirror_vertically(center) {
    this.normalize_justification(false);
    let y = this.text_pos.y;
    y -= center.y;
    y *= -1;
    y += center.y;
    if (this.text_angle.is_horizontal) {
      this.v_align = swap_values(this.v_align, "top", "bottom");
    } else {
      this.h_align = swap_values(this.h_align, "left", "right");
    }
    this.text_pos.y = y;
    this.normalize_justification(true);
  }
};
function swap_values(v, a, b) {
  if (v == a) {
    return b;
  } else if (v == b) {
    return a;
  }
  return v;
}
__name(swap_values, "swap_values");

// src/hurt/kicanvas/kicad/text/sch-field.ts
var SchField = class extends EDAText {
  constructor(text, parent) {
    super(text);
    this.parent = parent;
  }
  static {
    __name(this, "SchField");
  }
  get shown_text() {
    if (this.text == "~") {
      return "";
    }
    return this.text;
  }
  /** Get effective rotation when drawing, taking into account the parent
   * position orientation, and transformation.
   */
  get draw_rotation() {
    let this_deg = this.text_angle.degrees;
    const parent_transform = this.parent?.transform ?? Matrix3.identity();
    if (Math.abs(parent_transform.elements[1]) == 1) {
      if (this_deg == 0 || this_deg == 180) {
        this_deg = 90;
      } else {
        this_deg = 0;
      }
    }
    return Angle.from_degrees(this_deg);
  }
  get position() {
    if (this.parent) {
      let relative_pos = this.text_pos.sub(this.parent.position);
      relative_pos = this.parent.transform.transform(relative_pos);
      return relative_pos.add(this.parent.position);
    }
    return this.text_pos;
  }
  get bounding_box() {
    const bbox = this.get_text_box();
    if (!this.parent?.is_symbol) {
      return bbox;
    }
    const origin = this.parent?.position ?? new Vec2(0, 0);
    const pos = this.text_pos.sub(origin);
    let begin = bbox.start.sub(origin);
    let end = bbox.end.sub(origin);
    begin = this.text_angle.rotate_point(begin, pos);
    end = this.text_angle.rotate_point(end, pos);
    begin.y = mirror(begin.y, pos.y);
    end.y = mirror(end.y, pos.y);
    const transform = this.parent?.transform ?? Matrix3.identity();
    bbox.start = transform.transform(begin);
    bbox.end = transform.transform(end);
    bbox.start = bbox.start.add(origin);
    return bbox;
  }
};
function mirror(v, ref = 0) {
  return -(v - ref) + ref;
}
__name(mirror, "mirror");

// src/hurt/kicanvas/kicad/text/sch-text.ts
var SchText = class extends EDAText {
  static {
    __name(this, "SchText");
  }
  constructor(text) {
    super(text);
  }
  apply_at(at) {
    super.apply_at(at);
    this.set_spin_style_from_angle(this.text_angle);
  }
  set_spin_style_from_angle(a) {
    switch (a.degrees) {
      default:
      case 0:
        this.text_angle.degrees = 0;
        this.h_align = "left";
        break;
      case 90:
        this.text_angle.degrees = 90;
        this.h_align = "left";
        break;
      case 180:
        this.text_angle.degrees = 0;
        this.h_align = "right";
        break;
      case 270:
        this.text_angle.degrees = 90;
        this.h_align = "right";
        break;
    }
    this.v_align = "bottom";
  }
  get shown_text() {
    return this.text;
  }
};

// src/hurt/kicanvas/viewers/base/view-layers.ts
var ViewLayer = class {
  /**
   * Create a new Layer.
   * @param layer_set - the LayerSet that this Layer belongs to
   * @param name - this layer's name
   * @param visible - controls whether the layer is visible when rendering, may be a function returning a boolean.
   */
  constructor(layer_set, name, visible2 = true, interactive = false, color = Color.white) {
    this.highlighted = false;
    /**
     * True if this layer contains interactive items that are findable via
     * ViewLayerSet.query_point
     */
    this.interactive = false;
    /**
     * A map of board items to bounding boxes
     * A board item can have graphics on multiple layers, the bounding box provided
     * here is only valid for this layer.
     */
    this.bboxes = /* @__PURE__ */ new Map();
    this.#visible = visible2;
    this.layer_set = layer_set;
    this.name = name;
    this.color = color;
    this.interactive = interactive;
    this.items = [];
  }
  static {
    __name(this, "ViewLayer");
  }
  #visible;
  dispose() {
    this.clear();
  }
  clear() {
    this.graphics?.dispose();
    this.graphics = void 0;
    this.items = [];
    this.bboxes.clear();
  }
  get visible() {
    if (this.#visible instanceof Function) {
      return this.#visible();
    } else {
      return this.#visible;
    }
  }
  set visible(v) {
    this.#visible = v;
  }
  /** The overall bounding box of all items on this layer */
  get bbox() {
    return BBox.combine(this.bboxes.values());
  }
  /** @yields a list of BBoxes that contain the given point */
  *query_point(p) {
    for (const bb of this.bboxes.values()) {
      if (bb.contains_point(p)) {
        yield bb;
      }
    }
  }
};
var ViewLayerSet = class {
  static {
    __name(this, "ViewLayerSet");
  }
  #layer_list = [];
  #layer_map = /* @__PURE__ */ new Map();
  #overlay;
  #markers;
  /**
   * Create a new LayerSet
   */
  constructor() {
    this.#overlay = new ViewLayer(
      this,
      ":Overlay" /* overlay */,
      true,
      false,
      Color.white
    );
    this.#markers = new ViewLayer(this, ":Markers" /* markers */);
  }
  /**
   * Dispose of any resources held by layers
   */
  dispose() {
    this.#overlay.dispose();
    this.#markers.dispose();
    for (const layer of this.#layer_list) {
      layer.dispose();
    }
    this.#layer_list.length = 0;
    this.#layer_map.clear();
  }
  /**
   * Adds layers to the set. Layers should be added front to back.
   */
  add(...layers) {
    for (const layer of layers) {
      this.#layer_list.push(layer);
      this.#layer_map.set(layer.name, layer);
    }
  }
  /**
   * @yields layers in the order they were added (front to back), does not
   * include the overlay layer.
   */
  *in_order() {
    for (const layer of this.#layer_list) {
      yield layer;
    }
  }
  /**
   * @yields layers in the order they should be drawn (back to front),
   * including the overlay layer.
   */
  *in_display_order() {
    for (let i = this.#layer_list.length - 1; i >= 0; i--) {
      const layer = this.#layer_list[i];
      if (!layer.highlighted) {
        yield layer;
      }
    }
    for (let i = this.#layer_list.length - 1; i >= 0; i--) {
      const layer = this.#layer_list[i];
      if (layer.highlighted) {
        yield layer;
      }
    }
    yield this.#markers;
    yield this.#overlay;
  }
  /**
   * Gets a Layer by name
   */
  by_name(name) {
    return this.#layer_map.get(name);
  }
  /**
   * Returns all layers that "match" the given pattern.
   */
  *query(predicate) {
    for (const l of this.#layer_list) {
      if (predicate(l)) {
        yield l;
      }
    }
  }
  /**
   * Gets the special overlay layer, which is always visible and always
   * drawn above all others.
   */
  get overlay() {
    return this.#overlay;
  }
  /**
   * Gets the layer for check markers (FART), drawn just below the overlay.
   */
  get markers() {
    return this.#markers;
  }
  /**
   * Highlights the given layer(s), by default they're drawn above other layers.
   */
  highlight(layer_or_layers) {
    let layer_names = [];
    if (layer_or_layers) {
      layer_names = iterable_as_array(layer_or_layers).map(
        (v) => v instanceof ViewLayer ? v.name : v
      );
    }
    for (const l of this.#layer_list) {
      if (layer_names.includes(l.name)) {
        l.highlighted = true;
      } else {
        l.highlighted = false;
      }
    }
  }
  is_any_layer_highlighted() {
    for (const l of this.#layer_list) {
      if (l.highlighted) {
        return true;
      }
    }
    return false;
  }
  *grid_layers() {
    yield this.by_name(":Grid" /* grid */);
  }
  /**
   * @yields a list of interactive layers
   */
  *interactive_layers() {
    for (const layer of this.in_order()) {
      if (layer.interactive && layer.visible) {
        yield layer;
      }
    }
  }
  /**
   * @yields layers and bounding boxes that contain the given point.
   */
  *query_point(p) {
    for (const layer of this.interactive_layers()) {
      for (const bbox of layer.query_point(p)) {
        yield { layer, bbox };
      }
    }
  }
  /**
   * @yields bboxes on interactive layers for the given item.
   */
  *query_item_bboxes(item) {
    for (const layer of this.interactive_layers()) {
      const bbox = layer.bboxes.get(item);
      if (bbox) {
        yield bbox;
      }
    }
  }
  /**
   * @return a bounding box encompassing all elements from all layers.
   */
  get bbox() {
    const bboxes = [];
    for (const layer of this.in_order()) {
      bboxes.push(layer.bbox);
    }
    return BBox.combine(bboxes);
  }
};

// src/hurt/kicanvas/viewers/base/painter.ts
var log3 = new Logger("kicanvas:project");
var ItemPainter = class {
  constructor(view_painter, gfx) {
    this.view_painter = view_painter;
    this.gfx = gfx;
  }
  static {
    __name(this, "ItemPainter");
  }
  get theme() {
    return this.view_painter.theme;
  }
};
var DocumentPainter = class {
  /**
   * Create a ViewPainter.
   */
  constructor(gfx, layers, theme2) {
    this.gfx = gfx;
    this.layers = layers;
    this.theme = theme2;
  }
  static {
    __name(this, "DocumentPainter");
  }
  #painters = /* @__PURE__ */ new Map();
  set painter_list(painters) {
    for (const painter of painters) {
      for (const type of painter.classes) {
        this.#painters.set(type, painter);
      }
    }
  }
  get painters() {
    return this.#painters;
  }
  paint(document) {
    log3.debug("Painting");
    log3.debug("Sorting paintable items into layers");
    for (const item of document.items()) {
      const painter = this.painter_for(item);
      if (!painter) {
        log3.warn(`No painter found for ${item?.constructor.name}`);
        continue;
      }
      for (const layer_name of painter.layers_for(item)) {
        this.layers.by_name(layer_name)?.items.push(item);
      }
    }
    for (const layer of this.paintable_layers()) {
      log3.debug(
        `Painting layer ${layer.name} with ${layer.items.length} items`
      );
      this.paint_layer(layer);
    }
    log3.debug("Painting complete");
  }
  *paintable_layers() {
    yield* this.layers.in_display_order();
  }
  paint_layer(layer) {
    const bboxes = /* @__PURE__ */ new Map();
    this.gfx.start_layer(layer.name);
    for (const item of layer.items) {
      this.gfx.start_bbox();
      this.paint_item(layer, item);
      const bbox = this.gfx.end_bbox(item);
      bboxes.set(item, bbox);
    }
    layer.graphics = this.gfx.end_layer();
    layer.bboxes = bboxes;
  }
  paint_item(layer, item, ...rest) {
    const painter = this.painter_for(item);
    painter?.paint(layer, item, ...rest);
  }
  painter_for(item) {
    return this.painters.get(item.constructor);
  }
  layers_for(item) {
    return this.painters.get(item.constructor)?.layers_for(item) || [];
  }
};
var StrokePainter = class _StrokePainter {
  static {
    __name(this, "StrokePainter");
  }
  static line(lines, width, stroke_style, draw_line) {
    const stroke_type = stroke_style.stroke;
    if (stroke_type.type === "solid" || stroke_type.type === "default") {
      draw_line(lines);
      return;
    }
    for (const [start, end] of _StrokePainter.windowed2_iter(lines)) {
      this.line_helper(start, end, width, stroke_style, draw_line);
    }
  }
  static line_helper(start, end, width, stroke_style, draw_line) {
    const line_vec = end.sub(start);
    const line_len = line_vec.magnitude;
    const line_dir_vec = line_vec.normalize();
    const dot_len = StrokeParams.dot_length(width);
    const gap_len = StrokeParams.gap_length(width, stroke_style);
    const dash_len = StrokeParams.dash_length(width, stroke_style);
    let line_pattern = [];
    switch (stroke_style.stroke.type) {
      case "dash":
        line_pattern = [dash_len, gap_len];
        break;
      case "dot":
        line_pattern = [dot_len, gap_len];
        break;
      case "dash_dot":
        line_pattern = [dash_len, gap_len, dot_len, gap_len];
        break;
      case "dash_dot_dot":
        line_pattern = [
          dash_len,
          gap_len,
          dot_len,
          gap_len,
          dot_len,
          gap_len
        ];
        break;
      default:
        return;
    }
    let draw_len = 0;
    let pattern_index = 0;
    while (draw_len < line_len) {
      const pattern = line_pattern[pattern_index];
      const segment_len = Math.min(pattern, line_len - draw_len);
      if (pattern_index % 2 === 0 && segment_len > 0) {
        const seg_start = start.add(line_dir_vec.multiply(draw_len));
        const seg_end = seg_start.add(
          line_dir_vec.multiply(segment_len)
        );
        draw_line([seg_start, seg_end]);
      }
      draw_len += segment_len;
      pattern_index = (pattern_index + 1) % line_pattern.length;
    }
  }
  /** [1, 2, 3, 4, 5] -> [(1, 2), (2, 3), (3, 4), (4, 5), ...] */
  static *windowed2_iter(items) {
    for (let i = 0; i < items.length - 1; i++) {
      yield [items[i], items[i + 1]];
    }
  }
};

// src/hurt/kicanvas/viewers/board/layers.ts
var LayerNames = ((LayerNames3) => {
  LayerNames3["dwgs_user"] = "Dwgs.User";
  LayerNames3["cmts_user"] = "Cmts.User";
  LayerNames3["eco1_user"] = "Eco1.User";
  LayerNames3["eco2_user"] = "Eco2.User";
  LayerNames3["edge_cuts"] = "Edge.Cuts";
  LayerNames3["margin"] = "Margin";
  LayerNames3["user_1"] = "User.1";
  LayerNames3["user_2"] = "User.2";
  LayerNames3["user_3"] = "User.3";
  LayerNames3["user_4"] = "User.4";
  LayerNames3["user_5"] = "User.5";
  LayerNames3["user_6"] = "User.6";
  LayerNames3["user_7"] = "User.7";
  LayerNames3["user_8"] = "User.8";
  LayerNames3["user_9"] = "User.9";
  LayerNames3["anchors"] = ":Anchors";
  LayerNames3["non_plated_holes"] = ":NonPlatedHoles";
  LayerNames3["via_holes"] = ":Via:Holes";
  LayerNames3["pad_holes_netname"] = ":Pad:Holes:NetName";
  LayerNames3["pad_holes"] = ":Pad:Holes";
  LayerNames3["pad_holewalls"] = ":Pad:HoleWalls";
  LayerNames3["via_holewalls"] = ":Via:HoleWalls";
  LayerNames3["pads_front_netname"] = ":Pads:Front:NetName";
  LayerNames3["pads_front"] = ":Pads:Front";
  LayerNames3["f_cu"] = "F.Cu";
  LayerNames3["f_mask"] = "F.Mask";
  LayerNames3["f_silks"] = "F.SilkS";
  LayerNames3["f_adhes"] = "F.Adhes";
  LayerNames3["f_paste"] = "F.Paste";
  LayerNames3["f_crtyd"] = "F.CrtYd";
  LayerNames3["f_fab"] = "F.Fab";
  LayerNames3["in1_cu"] = "In1.Cu";
  LayerNames3["in2_cu"] = "In2.Cu";
  LayerNames3["in3_cu"] = "In3.Cu";
  LayerNames3["in4_cu"] = "In4.Cu";
  LayerNames3["in5_cu"] = "In5.Cu";
  LayerNames3["in6_cu"] = "In6.Cu";
  LayerNames3["in7_cu"] = "In7.Cu";
  LayerNames3["in8_cu"] = "In8.Cu";
  LayerNames3["in9_cu"] = "In9.Cu";
  LayerNames3["in10_cu"] = "In10.Cu";
  LayerNames3["in11_cu"] = "In11.Cu";
  LayerNames3["in12_cu"] = "In12.Cu";
  LayerNames3["in13_cu"] = "In13.Cu";
  LayerNames3["in14_cu"] = "In14.Cu";
  LayerNames3["in15_cu"] = "In15.Cu";
  LayerNames3["in16_cu"] = "In16.Cu";
  LayerNames3["in17_cu"] = "In17.Cu";
  LayerNames3["in18_cu"] = "In18.Cu";
  LayerNames3["in19_cu"] = "In19.Cu";
  LayerNames3["in20_cu"] = "In20.Cu";
  LayerNames3["in21_cu"] = "In21.Cu";
  LayerNames3["in22_cu"] = "In22.Cu";
  LayerNames3["in23_cu"] = "In23.Cu";
  LayerNames3["in24_cu"] = "In24.Cu";
  LayerNames3["in25_cu"] = "In25.Cu";
  LayerNames3["in26_cu"] = "In26.Cu";
  LayerNames3["in27_cu"] = "In27.Cu";
  LayerNames3["in28_cu"] = "In28.Cu";
  LayerNames3["in29_cu"] = "In29.Cu";
  LayerNames3["in30_cu"] = "In30.Cu";
  LayerNames3["pads_back_netname"] = ":Pads:Back:NetName";
  LayerNames3["pads_back"] = ":Pads:Back";
  LayerNames3["b_cu"] = "B.Cu";
  LayerNames3["b_mask"] = "B.Mask";
  LayerNames3["b_silks"] = "B.SilkS";
  LayerNames3["b_adhes"] = "B.Adhes";
  LayerNames3["b_paste"] = "B.Paste";
  LayerNames3["b_crtyd"] = "B.CrtYd";
  LayerNames3["b_fab"] = "B.Fab";
  LayerNames3[LayerNames3["drawing_sheet"] = ":DrawingSheet" /* drawing_sheet */] = "drawing_sheet";
  LayerNames3[LayerNames3["grid"] = ":Grid" /* grid */] = "grid";
  return LayerNames3;
})(LayerNames || {});
var HoleLayerNames = [
  ":NonPlatedHoles" /* non_plated_holes */,
  ":Via:Holes" /* via_holes */,
  ":Pad:Holes" /* pad_holes */,
  ":Pad:HoleWalls" /* pad_holewalls */,
  ":Via:HoleWalls" /* via_holewalls */
];
var CopperLayerNames = [
  "F.Cu" /* f_cu */,
  "In1.Cu" /* in1_cu */,
  "In2.Cu" /* in2_cu */,
  "In3.Cu" /* in3_cu */,
  "In4.Cu" /* in4_cu */,
  "In5.Cu" /* in5_cu */,
  "In6.Cu" /* in6_cu */,
  "In7.Cu" /* in7_cu */,
  "In8.Cu" /* in8_cu */,
  "In9.Cu" /* in9_cu */,
  "In10.Cu" /* in10_cu */,
  "In11.Cu" /* in11_cu */,
  "In12.Cu" /* in12_cu */,
  "In13.Cu" /* in13_cu */,
  "In14.Cu" /* in14_cu */,
  "In15.Cu" /* in15_cu */,
  "In16.Cu" /* in16_cu */,
  "In17.Cu" /* in17_cu */,
  "In18.Cu" /* in18_cu */,
  "In19.Cu" /* in19_cu */,
  "In20.Cu" /* in20_cu */,
  "In21.Cu" /* in21_cu */,
  "In22.Cu" /* in22_cu */,
  "In23.Cu" /* in23_cu */,
  "In24.Cu" /* in24_cu */,
  "In25.Cu" /* in25_cu */,
  "In26.Cu" /* in26_cu */,
  "In27.Cu" /* in27_cu */,
  "In28.Cu" /* in28_cu */,
  "In29.Cu" /* in29_cu */,
  "In30.Cu" /* in30_cu */,
  "B.Cu" /* b_cu */
];
function virtual_layer_for(physical_layer, virtual_name) {
  return `:${physical_layer}:${virtual_name}`;
}
__name(virtual_layer_for, "virtual_layer_for");
function is_virtual(name) {
  return name.startsWith(":");
}
__name(is_virtual, "is_virtual");
function is_virtual_for(physical_layer, layer_name) {
  return is_virtual(layer_name) && layer_name.startsWith(`:${physical_layer}:`);
}
__name(is_virtual_for, "is_virtual_for");
function is_pad_layer_for(physical_layer, layer_name) {
  let pad_layer_prefix = ":invaild";
  if (physical_layer === "F.Cu" /* f_cu */) {
    pad_layer_prefix = ":Pads:Front";
  } else if (physical_layer === "B.Cu" /* b_cu */) {
    pad_layer_prefix = ":Pads:Back";
  }
  const is_thru_hole = layer_name === ":Pad:Holes:NetName" /* pad_holes_netname */ || layer_name === ":Pad:Holes" /* pad_holes */ || layer_name === ":NonPlatedHoles" /* non_plated_holes */;
  const is_pad_copper = layer_name.startsWith(pad_layer_prefix);
  const is_pad_thru_hole = is_thru_hole && is_copper(physical_layer);
  return is_pad_copper || is_pad_thru_hole;
}
__name(is_pad_layer_for, "is_pad_layer_for");
function is_copper(name) {
  return name.endsWith(".Cu");
}
__name(is_copper, "is_copper");
function is_manufacturing_layer(name) {
  return name === "Edge.Cuts" /* edge_cuts */ || name === "Margin" /* margin */ || name.startsWith("F.") || name.startsWith("B.") || name.endsWith(".Cu");
}
__name(is_manufacturing_layer, "is_manufacturing_layer");
function* copper_layers_between(start_layer_name, end_layer_name) {
  let found_start = false;
  for (const layer_name of CopperLayerNames) {
    if (layer_name == start_layer_name) {
      found_start = true;
    }
    if (found_start) {
      yield layer_name;
    }
    if (layer_name == end_layer_name) {
      return;
    }
  }
}
__name(copper_layers_between, "copper_layers_between");
var LayerSet = class extends ViewLayerSet {
  /**
   * Create a new LayerSet
   */
  constructor(board, theme2) {
    super();
    this.theme = theme2;
    const board_layers = /* @__PURE__ */ new Map();
    for (const l of board.layers) {
      board_layers.set(l.canonical_name, l);
    }
    for (const layer_name of Object.values(LayerNames)) {
      if (!is_virtual(layer_name) && !board_layers.has(layer_name)) {
        continue;
      }
      let visible2 = true;
      let interactive = false;
      if (HoleLayerNames.includes(layer_name)) {
        visible2 = /* @__PURE__ */ __name(() => this.is_any_copper_layer_visible(), "visible");
        interactive = true;
      }
      if (layer_name == ":Pads:Front" /* pads_front */ || layer_name == ":Pads:Front:NetName" /* pads_front_netname */) {
        visible2 = /* @__PURE__ */ __name(() => this.by_name("F.Cu" /* f_cu */).visible, "visible");
        interactive = true;
      }
      if (layer_name == ":Pads:Back" /* pads_back */ || layer_name == ":Pads:Back:NetName" /* pads_back_netname */) {
        visible2 = /* @__PURE__ */ __name(() => this.by_name("B.Cu" /* b_cu */).visible, "visible");
        interactive = true;
      }
      if (layer_name == ":Pad:Holes:NetName" /* pad_holes_netname */) {
        visible2 = /* @__PURE__ */ __name(() => this.by_name(":Pad:Holes" /* pad_holes */).visible, "visible");
        interactive = true;
      }
      if (is_copper(layer_name)) {
        interactive = true;
        this.add(
          new ViewLayer(
            this,
            virtual_layer_for(
              layer_name,
              "BBViaHoles" /* bb_via_holes */
            ),
            () => this.by_name(layer_name).visible,
            false,
            this.color_for(":Via:Holes" /* via_holes */)
          )
        );
        this.add(
          new ViewLayer(
            this,
            virtual_layer_for(
              layer_name,
              "BBViaHoleWalls" /* bb_via_hole_walls */
            ),
            () => this.by_name(layer_name).visible,
            false,
            this.color_for(":Via:HoleWalls" /* via_holewalls */)
          )
        );
        this.add(
          new ViewLayer(
            this,
            virtual_layer_for(
              layer_name,
              "Zones" /* zones */
            ),
            () => this.by_name(layer_name).visible,
            false,
            this.color_for(layer_name)
          )
        );
      }
      this.add(
        new ViewLayer(
          this,
          layer_name,
          visible2,
          interactive,
          this.color_for(layer_name)
        )
      );
    }
  }
  static {
    __name(this, "LayerSet");
  }
  /**
   * Get the theme color for a given layer.
   */
  color_for(layer_name) {
    switch (layer_name) {
      case LayerNames.drawing_sheet:
        return this.theme["worksheet"] ?? Color.white;
      case ":Pads:Front" /* pads_front */:
        return this.theme["copper"]?.["f"] ?? Color.white;
      case ":Pads:Back" /* pads_back */:
        return this.theme["copper"]?.["b"] ?? Color.white;
      case ":NonPlatedHoles" /* non_plated_holes */:
        return this.theme["non_plated_hole"] ?? Color.white;
      case ":Via:Holes" /* via_holes */:
        return this.theme["via_hole"] ?? Color.white;
      case ":Via:HoleWalls" /* via_holewalls */:
        return this.theme["via_through"] ?? Color.white;
      case ":Pad:Holes" /* pad_holes */:
        return this.theme["background"] ?? Color.white;
      case ":Pad:HoleWalls" /* pad_holewalls */:
        return this.theme["pad_through_hole"] ?? Color.white;
      case ":Pads:Front:NetName" /* pads_front_netname */:
        return Color.white.with_alpha(0.8);
      case ":Pads:Back:NetName" /* pads_back_netname */:
        return Color.white.with_alpha(0.8);
      case ":Pad:Holes:NetName" /* pad_holes_netname */:
        return Color.white.with_alpha(0.8);
    }
    let name = layer_name;
    name = name.replace(":Zones:", "").replace(".", "_").toLowerCase();
    if (name.endsWith("_cu")) {
      name = name.replace("_cu", "");
      const copper_theme = this.theme.copper;
      return copper_theme[name] ?? Color.white;
    }
    return this.theme[name] ?? Color.white;
  }
  /**
   * @yields layers that correspond to board layers that should be
   *      displayed in the layer selection UI
   */
  *in_ui_order() {
    const order = [
      ...CopperLayerNames,
      "F.Adhes" /* f_adhes */,
      "B.Adhes" /* b_adhes */,
      "F.Paste" /* f_paste */,
      "B.Paste" /* b_paste */,
      "F.SilkS" /* f_silks */,
      "B.SilkS" /* b_silks */,
      "F.Mask" /* f_mask */,
      "B.Mask" /* b_mask */,
      "Dwgs.User" /* dwgs_user */,
      "Cmts.User" /* cmts_user */,
      "Eco1.User" /* eco1_user */,
      "Eco2.User" /* eco2_user */,
      "Edge.Cuts" /* edge_cuts */,
      "Margin" /* margin */,
      "F.CrtYd" /* f_crtyd */,
      "B.CrtYd" /* b_crtyd */,
      "F.Fab" /* f_fab */,
      "B.Fab" /* b_fab */,
      "User.1" /* user_1 */,
      "User.2" /* user_2 */,
      "User.3" /* user_3 */,
      "User.4" /* user_4 */,
      "User.5" /* user_5 */,
      "User.6" /* user_6 */,
      "User.7" /* user_7 */,
      "User.8" /* user_8 */,
      "User.9" /* user_9 */
    ];
    for (const name of order) {
      const layer = this.by_name(name);
      if (layer) {
        yield layer;
      }
    }
  }
  *copper_layers() {
    for (const name of CopperLayerNames) {
      const layer = this.by_name(name);
      if (layer) {
        yield layer;
      }
    }
  }
  *via_layers() {
    yield this.by_name(":Via:Holes" /* via_holes */);
    yield this.by_name(":Via:HoleWalls" /* via_holewalls */);
    for (const copper_name of CopperLayerNames) {
      for (const virtual_name of [
        "BBViaHoleWalls" /* bb_via_hole_walls */,
        "BBViaHoles" /* bb_via_holes */
      ]) {
        const layer = this.by_name(
          virtual_layer_for(copper_name, virtual_name)
        );
        if (layer) {
          yield layer;
        }
      }
    }
  }
  *zone_layers() {
    for (const copper_name of CopperLayerNames) {
      const zones_name = virtual_layer_for(
        copper_name,
        "Zones" /* zones */
      );
      const layer = this.by_name(zones_name);
      if (layer) {
        yield layer;
      }
    }
  }
  *pad_layers() {
    yield this.by_name(":Pads:Front:NetName" /* pads_front_netname */);
    yield this.by_name(":Pads:Front" /* pads_front */);
    yield this.by_name(":Pads:Back:NetName" /* pads_back_netname */);
    yield this.by_name(":Pads:Back" /* pads_back */);
  }
  *pad_hole_layers() {
    yield this.by_name(":Pad:Holes" /* pad_holes */);
    yield this.by_name(":Pad:Holes:NetName" /* pad_holes_netname */);
    yield this.by_name(":Pad:HoleWalls" /* pad_holewalls */);
  }
  /**
   * @returns true if any copper layer is enabled and visible.
   */
  is_any_copper_layer_visible() {
    for (const layer of this.copper_layers()) {
      if (layer.visible) {
        return true;
      }
    }
    return false;
  }
  /**
   * Highlights the given layer.
   *
   * The board viewer has to make sure to also highlight associated virtual
   * layers when a physical layer is highlighted
   */
  highlight(layer) {
    let layer_name = "";
    if (layer instanceof ViewLayer) {
      layer_name = layer.name;
    } else if (is_string(layer)) {
      layer_name = layer;
    }
    const matching_layers = this.query(
      (l) => l.name == layer_name || is_virtual_for(layer_name, l.name) || is_pad_layer_for(layer_name, l.name)
    );
    super.highlight(matching_layers);
  }
};

// src/hurt/kicanvas/viewers/board/painter.ts
var BoardItemPainter = class extends ItemPainter {
  static {
    __name(this, "BoardItemPainter");
  }
  get theme() {
    return this.view_painter.theme;
  }
  /** Alias for BoardPainter.filter_net */
  get filter_net() {
    return this.view_painter.filter_net;
  }
  isFillValid(fill) {
    return Boolean(fill && fill !== "none" && fill !== "no");
  }
};
var GraphicItemPainter = class extends BoardItemPainter {
  static {
    __name(this, "GraphicItemPainter");
  }
  styled_line(lines, width, color, stroke_style) {
    const draw_line = /* @__PURE__ */ __name((lines2) => {
      this.gfx.line(lines2, width, color);
    }, "draw_line");
    StrokePainter.line(lines, width, stroke_style, draw_line);
  }
};
var NetNameItemPainter = class extends BoardItemPainter {
  static {
    __name(this, "NetNameItemPainter");
  }
  // Drawing the netname on `center` in region `region`
  draw_net_name(net_name, center, text_width, max_font_size, color) {
    const text_attr = new TextAttributes();
    const text_center = center.copy().multiply(1e4);
    const stroke_width = text_width / Math.max(net_name.length, 3);
    const netname_font_size = Math.min(max_font_size, stroke_width) * 1e4 * 0.95;
    text_attr.color = color;
    text_attr.bold = true;
    text_attr.size = new Vec2(netname_font_size, netname_font_size);
    text_attr.stroke_width = netname_font_size / 8;
    text_attr.mirrored = this.gfx.state.flipped;
    StrokeFont.default().draw(this.gfx, net_name, text_center, text_attr);
  }
  // Get displayed netname, e.g. "Sheet/Name" -> "Name"
  static displayed_netname(netname) {
    if (!netname) return void 0;
    const level_names = netname.split("/");
    return level_names.slice(-1)[0];
  }
};
var LinePainter = class extends GraphicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [GrLine, FpLine];
  }
  static {
    __name(this, "LinePainter");
  }
  layers_for(item) {
    return [item.layer];
  }
  paint(layer, s) {
    if (this.filter_net) return;
    const points = [s.start, s.end];
    this.styled_line(points, s.width, layer.color, s.stroke_params);
  }
};
var RectPainter = class extends GraphicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [GrRect, FpRect];
  }
  static {
    __name(this, "RectPainter");
  }
  layers_for(item) {
    return [item.layer];
  }
  paint(layer, r) {
    if (this.filter_net) return;
    const color = layer.color;
    const points = [
      r.start,
      new Vec2(r.end.x, r.start.y),
      r.end,
      new Vec2(r.start.x, r.end.y),
      r.start
    ];
    this.styled_line(points, r.width, color, r.stroke_params);
    if (this.isFillValid(r.fill)) {
      this.gfx.polygon(new Polygon(points, color));
    }
  }
};
var PolyPainter = class extends GraphicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Poly, GrPoly, FpPoly];
  }
  static {
    __name(this, "PolyPainter");
  }
  layers_for(item) {
    return [item.layer];
  }
  paint(layer, p) {
    if (this.filter_net) return;
    const color = layer.color;
    if (p.width) {
      this.styled_line(
        [...p.polyline, p.polyline[0]],
        p.width,
        color,
        p.stroke_params
      );
    }
    if (this.isFillValid(p.fill)) {
      this.gfx.polygon(new Polygon(p.polyline, color));
    }
  }
};
var ArcPainter = class extends GraphicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [GrArc, FpArc];
  }
  static {
    __name(this, "ArcPainter");
  }
  layers_for(item) {
    return [item.layer];
  }
  paint(layer, a) {
    if (this.filter_net) return;
    const arc2 = a.arc;
    const points = arc2.to_polyline();
    this.gfx.line(new Polyline(points, arc2.width, layer.color));
  }
};
var CirclePainter = class extends GraphicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [GrCircle, FpCircle];
  }
  static {
    __name(this, "CirclePainter");
  }
  layers_for(item) {
    return [item.layer];
  }
  paint(layer, c) {
    if (this.filter_net) return;
    const color = layer.color;
    const radius = c.center.sub(c.end).magnitude;
    const arc2 = new Arc(
      c.center,
      radius,
      new Angle(0),
      new Angle(2 * Math.PI),
      c.width
    );
    if (this.isFillValid(c.fill)) {
      this.gfx.circle(
        new Circle(arc2.center, arc2.radius + (c.width ?? 0), color)
      );
    } else {
      const points = arc2.to_polyline();
      this.gfx.line(new Polyline(points, arc2.width, color));
    }
  }
};
var TraceSegmentPainter = class extends NetNameItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [LineSegment];
  }
  static {
    __name(this, "TraceSegmentPainter");
  }
  layers_for(item) {
    return [item.layer];
  }
  paint(layer, s) {
    if (this.filter_net && s.net != this.filter_net) {
      return;
    }
    const points = [s.start, s.end];
    this.gfx.line(new Polyline(points, s.width, layer.color));
  }
};
var TraceArcPainter = class extends NetNameItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [ArcSegment];
  }
  static {
    __name(this, "TraceArcPainter");
  }
  layers_for(item) {
    return [item.layer];
  }
  paint(layer, a) {
    if (this.filter_net && a.net != this.filter_net) {
      return;
    }
    const arc2 = Arc.from_three_points(a.start, a.mid, a.end, a.width);
    const points = arc2.to_polyline();
    this.gfx.line(new Polyline(points, arc2.width, layer.color));
  }
};
var ViaPainter = class extends NetNameItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Via];
  }
  static {
    __name(this, "ViaPainter");
  }
  layers_for(v) {
    if (v.layers) {
      const layers = [];
      for (const cu_layer of copper_layers_between(
        v.layers[0],
        v.layers[1]
      )) {
        layers.push(
          virtual_layer_for(
            cu_layer,
            "BBViaHoles" /* bb_via_holes */
          )
        );
        layers.push(
          virtual_layer_for(
            cu_layer,
            "BBViaHoleWalls" /* bb_via_hole_walls */
          )
        );
      }
      return layers;
    } else {
      return [":Via:Holes" /* via_holes */, ":Via:HoleWalls" /* via_holewalls */];
    }
  }
  paint(layer, v) {
    if (this.filter_net && v.net != this.filter_net) {
      return;
    }
    const color = layer.color;
    if (layer.name.endsWith("HoleWalls") || layer.name == ":Overlay" /* overlay */) {
      this.gfx.circle(new Circle(v.at.position, v.size / 2, color));
    } else if (layer.name.endsWith("Holes")) {
      this.gfx.circle(new Circle(v.at.position, v.drill / 2, color));
      if ((v.type == "blind" || v.type == "micro") && v.layers) {
        this.gfx.arc(
          v.at.position,
          v.size / 2 - v.size / 8,
          Angle.from_degrees(180 + 70),
          Angle.from_degrees(360 - 70),
          v.size / 4,
          layer.layer_set.by_name(v.layers[0])?.color ?? Color.transparent_black
        );
        this.gfx.arc(
          v.at.position,
          v.size / 2 - v.size / 8,
          Angle.from_degrees(70),
          Angle.from_degrees(180 - 70),
          v.size / 4,
          layer.layer_set.by_name(v.layers[1])?.color ?? Color.transparent_black
        );
      }
    }
  }
};
var ZonePainter = class extends BoardItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Zone];
  }
  static {
    __name(this, "ZonePainter");
  }
  layers_for(z) {
    const layers = z.layers ?? [z.layer];
    if (layers.length && layers[0] == "F&B.Cu") {
      layers.shift();
      layers.push("F.Cu", "B.Cu");
    }
    return layers.map((l) => {
      if (CopperLayerNames.includes(l)) {
        return virtual_layer_for(l, "Zones" /* zones */);
      } else {
        return l;
      }
    });
  }
  paint(layer, z) {
    if (!z.filled_polygons) {
      return;
    }
    if (this.filter_net && z.net != this.filter_net) {
      return;
    }
    for (const p of z.filled_polygons) {
      if (!layer.name.includes(p.layer) && layer.name != ":Overlay" /* overlay */) {
        continue;
      }
      this.gfx.polygon(new Polygon(p.polyline, layer.color));
    }
  }
};
var PadPainter = class _PadPainter extends NetNameItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Pad];
  }
  static {
    __name(this, "PadPainter");
  }
  layers_for(pad) {
    const layers = [];
    for (const layer of pad.layers) {
      if (layer == "*.Cu") {
        layers.push(":Pads:Front" /* pads_front */);
        layers.push(":Pads:Back" /* pads_back */);
      } else if (layer == "F.Cu") {
        layers.push(":Pads:Front" /* pads_front */);
      } else if (layer == "B.Cu") {
        layers.push(":Pads:Back" /* pads_back */);
      } else if (layer == "*.Mask") {
        layers.push("F.Mask" /* f_mask */);
        layers.push("B.Mask" /* b_mask */);
      } else if (layer == "*.Paste") {
        layers.push("F.Paste" /* f_paste */);
        layers.push("B.Paste" /* b_paste */);
      } else {
        layers.push(layer);
      }
    }
    switch (pad.type) {
      case "thru_hole":
        layers.push(":Pad:HoleWalls" /* pad_holewalls */);
        layers.push(":Pad:Holes:NetName" /* pad_holes_netname */);
        layers.push(":Pad:Holes" /* pad_holes */);
        break;
      case "np_thru_hole":
        layers.push(":NonPlatedHoles" /* non_plated_holes */);
        break;
      case "smd":
        if (layers.includes(":Pads:Front" /* pads_front */)) {
          layers.push(":Pads:Front:NetName" /* pads_front_netname */);
        } else if (layers.includes(":Pads:Back" /* pads_back */)) {
          layers.push(":Pads:Back:NetName" /* pads_back_netname */);
        }
        break;
      case "connect":
        break;
      default:
        warn(`Unhandled pad type "${pad.type}"`);
        break;
    }
    return layers;
  }
  paint(layer, pad) {
    if (this.filter_net && pad.net?.number != this.filter_net) {
      return;
    }
    const color = layer.color;
    const position_mat = Matrix3.translation(
      pad.at.position.x,
      pad.at.position.y
    );
    position_mat.rotate_self(-Angle.deg_to_rad(pad.parent.at.rotation));
    position_mat.rotate_self(Angle.deg_to_rad(pad.at.rotation));
    this.gfx.state.push();
    this.gfx.state.multiply(position_mat);
    const center = new Vec2(0, 0);
    const is_hole_layer = layer.name == ":Pad:Holes" /* pad_holes */ || layer.name == ":NonPlatedHoles" /* non_plated_holes */;
    const is_netname_layer = layer.name == ":Pads:Front:NetName" /* pads_front_netname */ || layer.name == ":Pads:Back:NetName" /* pads_back_netname */ || layer.name == ":Pad:Holes:NetName" /* pad_holes_netname */;
    const net_name = _PadPainter.pad_netname(pad);
    if (is_netname_layer) {
      const pad_size = _PadPainter.get_pad_orth_size(pad);
      let max_width = pad_size.x;
      let max_font_size = pad_size.y;
      let text_rotated = -pad.parent.at.rotation;
      if (pad_size.x < pad_size.y * 0.95) {
        text_rotated += 90;
        max_width = pad_size.y;
        max_font_size = pad_size.x;
      }
      max_font_size = Math.min(max_font_size, 10);
      const pad_rotate = pad.at.rotation;
      while (pad_rotate + text_rotated > 90) {
        text_rotated -= 180;
      }
      while (pad_rotate + text_rotated <= -90) {
        text_rotated += 180;
      }
      let y_offset_pad_num = 0;
      let y_offset_pad_net = 0;
      if (net_name !== void 0 && pad.number !== "") {
        max_font_size = max_font_size / 3;
        y_offset_pad_net = max_font_size / 1.4;
        y_offset_pad_num = max_font_size / 1.7;
      }
      if (pad.drill?.offset) {
        this.gfx.state.matrix.translate_self(
          pad.drill.offset.x,
          pad.drill.offset.y
        );
      }
      const rotate_mat = Matrix3.rotation(Angle.deg_to_rad(text_rotated));
      this.gfx.state.multiply(rotate_mat);
      if (pad.number !== "") {
        this.draw_net_name(
          pad.number,
          new Vec2(0, -y_offset_pad_num),
          max_width,
          max_font_size,
          color
        );
      }
      if (net_name !== void 0) {
        this.draw_net_name(
          net_name,
          new Vec2(0, y_offset_pad_net),
          max_width,
          max_font_size,
          color
        );
      }
    } else if (is_hole_layer && pad.drill != null) {
      if (!pad.drill.oval) {
        const drill_pos = center;
        this.gfx.circle(
          new Circle(drill_pos, pad.drill.diameter / 2, color)
        );
      } else {
        const half_size = new Vec2(
          pad.drill.diameter / 2,
          (pad.drill.width ?? 0) / 2
        );
        const half_width = Math.min(half_size.x, half_size.y);
        const half_len = new Vec2(
          half_size.x - half_width,
          half_size.y - half_width
        );
        const drill_pos = center.add(pad.drill.offset);
        const drill_start = drill_pos.sub(half_len);
        const drill_end = drill_pos.add(half_len);
        this.gfx.line(
          new Polyline(
            [drill_start, drill_end],
            half_width * 2,
            color
          )
        );
      }
    } else {
      let shape = pad.shape;
      if (shape == "custom" && pad.options?.anchor) {
        shape = pad.options.anchor;
      }
      if (pad.drill?.offset) {
        this.gfx.state.matrix.translate_self(
          pad.drill.offset.x,
          pad.drill.offset.y
        );
      }
      switch (shape) {
        case "circle":
          this.gfx.circle(new Circle(center, pad.size.x / 2, color));
          break;
        case "rect":
          {
            const rect_points = [
              new Vec2(-pad.size.x / 2, -pad.size.y / 2),
              new Vec2(pad.size.x / 2, -pad.size.y / 2),
              new Vec2(pad.size.x / 2, pad.size.y / 2),
              new Vec2(-pad.size.x / 2, pad.size.y / 2)
            ];
            this.gfx.polygon(new Polygon(rect_points, color));
          }
          break;
        case "roundrect":
        case "trapezoid":
          {
            const rounding = Math.min(pad.size.x, pad.size.y) * (pad.roundrect_rratio ?? 0);
            let half_size = new Vec2(
              pad.size.x / 2,
              pad.size.y / 2
            );
            half_size = half_size.sub(new Vec2(rounding, rounding));
            let trap_delta = pad.rect_delta ? pad.rect_delta.copy() : new Vec2(0, 0);
            trap_delta = trap_delta.multiply(0.5);
            const rect_points = [
              new Vec2(
                -half_size.x - trap_delta.y,
                half_size.y + trap_delta.x
              ),
              new Vec2(
                half_size.x + trap_delta.y,
                half_size.y - trap_delta.x
              ),
              new Vec2(
                half_size.x - trap_delta.y,
                -half_size.y + trap_delta.x
              ),
              new Vec2(
                -half_size.x + trap_delta.y,
                -half_size.y - trap_delta.x
              )
            ];
            this.gfx.polygon(new Polygon(rect_points, color));
            this.gfx.line(
              new Polyline(
                [...rect_points, rect_points[0]],
                rounding * 2,
                color
              )
            );
          }
          break;
        case "oval":
          {
            const half_size = new Vec2(
              pad.size.x / 2,
              pad.size.y / 2
            );
            const half_width = Math.min(half_size.x, half_size.y);
            const half_len = new Vec2(
              half_size.x - half_width,
              half_size.y - half_width
            );
            const pad_pos = center;
            const pad_start = pad_pos.sub(half_len);
            const pad_end = pad_pos.add(half_len);
            if (pad_start.equals(pad_end)) {
              this.gfx.circle(
                new Circle(pad_pos, half_width, color)
              );
            } else {
              this.gfx.line(
                new Polyline(
                  [pad_start, pad_end],
                  half_width * 2,
                  color
                )
              );
            }
          }
          break;
        default:
          warn(`Unknown pad shape "${pad.shape}"`);
          break;
      }
      if (pad.shape == "custom" && pad.primitives) {
        for (const prim of pad.primitives) {
          this.view_painter.paint_item(layer, prim);
        }
      }
    }
    this.gfx.state.pop();
  }
  // Get displayed netname for a pad, if it's no_connect, return "X"
  static pad_netname(pad) {
    if (pad.pintype !== void 0 && pad.pintype.includes("no_connect")) {
      return "X";
    }
    return _PadPainter.displayed_netname(pad.netname);
  }
  // Get pad outline size
  static get_pad_orth_size(pad) {
    const pad_size = pad.size.copy();
    const obj_angle = pad.parent.at.rotation + 36e3;
    if (obj_angle % 180 !== 0) {
      [pad_size.x, pad_size.y] = [pad_size.y, pad_size.x];
    }
    const limit = Math.min(pad_size.x, pad_size.y) * 1.1;
    if (pad_size.x > limit && pad_size.y > limit) {
      pad_size.x = limit;
      pad_size.y = limit;
    }
    return pad_size;
  }
};
var GrTextPainter = class extends BoardItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [GrText];
  }
  static {
    __name(this, "GrTextPainter");
  }
  layers_for(t) {
    return [t.layer.name];
  }
  paint(layer, t) {
    if (this.filter_net) return;
    if (t.hide || !t.shown_text) {
      return;
    }
    if (t.render_cache) {
      for (const poly of t.render_cache.polygons) {
        this.view_painter.paint_item(layer, poly);
      }
      return;
    }
    const edatext = new EDAText(t.shown_text);
    edatext.apply_effects(t.effects);
    edatext.apply_at(t.at);
    edatext.attributes.color = layer.color;
    if (!is_manufacturing_layer(layer.name) && this.gfx.state.flipped) {
    }
    this.gfx.state.push();
    StrokeFont.default().draw(
      this.gfx,
      edatext.shown_text,
      edatext.text_pos,
      edatext.attributes
    );
    this.gfx.state.pop();
  }
};
var FpTextPainter = class extends BoardItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [FpText];
  }
  static {
    __name(this, "FpTextPainter");
  }
  layers_for(t) {
    if (t.hide) {
      return [];
    } else {
      return [t.layer.name];
    }
  }
  paint(layer, t) {
    if (this.filter_net) return;
    if (t.hide || !t.shown_text) {
      return;
    }
    if (t.render_cache) {
      this.gfx.state.push();
      this.gfx.state.matrix = Matrix3.identity();
      for (const poly of t.render_cache.polygons) {
        this.view_painter.paint_item(layer, poly);
      }
      this.gfx.state.pop();
      return;
    }
    const edatext = new EDAText(t.shown_text);
    edatext.apply_effects(t.effects);
    edatext.apply_at(t.at);
    edatext.attributes.keep_upright = !t.at.unlocked;
    edatext.attributes.color = layer.color;
    if (t.parent) {
      const rot = Angle.from_degrees(t.parent.at.rotation);
      let pos = edatext.text_pos;
      pos = rot.rotate_point(pos, new Vec2(0, 0));
      pos = pos.add(t.parent.at.position.multiply(1e4));
      edatext.text_pos.set(pos);
    }
    if (edatext.attributes.keep_upright) {
      while (edatext.text_angle.degrees > 90) {
        edatext.text_angle.degrees -= 180;
      }
      while (edatext.text_angle.degrees <= -90) {
        edatext.text_angle.degrees += 180;
      }
    }
    this.gfx.state.push();
    this.gfx.state.matrix = Matrix3.identity();
    StrokeFont.default().draw(
      this.gfx,
      edatext.shown_text,
      edatext.text_pos,
      edatext.attributes
    );
    this.gfx.state.pop();
  }
};
var PropertyTextPainter = class extends BoardItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [SymbolProperty];
  }
  static {
    __name(this, "PropertyTextPainter");
  }
  layers_for(t) {
    return [t.layer];
  }
  paint(layer, t) {
    if (this.filter_net) return;
    if (t.hide || !t.shown_text || !t.has_symbol_prop) {
      return;
    }
    const edatext = new EDAText(t.shown_text);
    edatext.apply_effects(t.effects);
    edatext.apply_at(t.at);
    edatext.attributes.color = layer.color;
    edatext.attributes.keep_upright = !t.at.unlocked;
    if (edatext.attributes.keep_upright) {
      while (edatext.text_angle.degrees > 90) {
        edatext.text_angle.degrees -= 180;
      }
      while (edatext.text_angle.degrees <= -90) {
        edatext.text_angle.degrees += 180;
      }
    }
    if (t.parent) {
      const rot = t.parent.at.rotation;
      edatext.text_angle.degrees -= rot;
    }
    this.gfx.state.push();
    StrokeFont.default().draw(
      this.gfx,
      edatext.shown_text,
      edatext.text_pos,
      edatext.attributes
    );
    this.gfx.state.pop();
  }
};
var DimensionPainter = class extends BoardItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Dimension];
  }
  static {
    __name(this, "DimensionPainter");
  }
  layers_for(d) {
    return [d.layer];
  }
  paint(layer, d) {
    switch (d.type) {
      case "orthogonal":
      case "aligned":
        this.paint_linear(layer, d);
        break;
      case "center":
        this.paint_center(layer, d);
        break;
      case "radial":
        this.paint_radial(layer, d);
        break;
      case "leader":
        this.paint_leader(layer, d);
        break;
    }
  }
  paint_center(layer, d) {
    const thickness = d.style.thickness ?? 0.2;
    let arm = d.end.sub(d.start);
    this.gfx.line(
      [d.start.sub(arm), d.start.add(arm)],
      thickness,
      layer.color
    );
    arm = Angle.from_degrees(90).rotate_point(arm);
    this.gfx.line(
      [d.start.sub(arm), d.start.add(arm)],
      thickness,
      layer.color
    );
  }
  paint_radial(layer, d) {
    const thickness = d.style.thickness ?? 0.2;
    const center = d.start.copy();
    let center_arm = new Vec2(0, d.style.arrow_length);
    this.gfx.line(
      [center.sub(center_arm), center.add(center_arm)],
      thickness,
      layer.color
    );
    center_arm = Angle.from_degrees(90).rotate_point(center_arm);
    this.gfx.line(
      [center.sub(center_arm), center.add(center_arm)],
      thickness,
      layer.color
    );
    let radial = d.end.sub(d.start);
    radial = radial.resize(d.leader_length);
    const text = this.make_text(layer, d);
    const text_bbox = text.get_text_box().scale(1 / 1e4);
    const line_segs = [d.end, d.end.add(radial), d.gr_text.at.position];
    const textbox_pt = text_bbox.intersect_segment(
      line_segs[1],
      line_segs[2]
    );
    if (textbox_pt) {
      line_segs[2] = textbox_pt;
    }
    this.gfx.line(line_segs, thickness, layer.color);
    const arrow_angle = Angle.from_degrees(27.5);
    const inv_radial_angle = radial.angle.negative();
    const arrow_seg = new Vec2(d.style.arrow_length, 0);
    const arrow_end_pos = inv_radial_angle.add(arrow_angle).rotate_point(arrow_seg);
    const arrow_end_neg = inv_radial_angle.sub(arrow_angle).rotate_point(arrow_seg);
    this.gfx.line(
      [d.end.add(arrow_end_neg), d.end, d.end.add(arrow_end_pos)],
      thickness,
      layer.color
    );
    this.paint_text(text);
  }
  paint_leader(layer, d) {
    const thickness = d.style.thickness ?? 0.2;
    const text = this.make_text(layer, d);
    const text_bbox = text.get_text_box().grow(text.text_width / 2, text.get_effective_text_thickness() * 2).scale(1 / 1e4);
    const start = d.start.add(
      d.end.sub(d.start).resize(d.style.extension_offset)
    );
    const line_segs = [start, d.end, d.gr_text.at.position];
    const textbox_pt = text_bbox.intersect_segment(
      line_segs[1],
      line_segs[2]
    );
    if (textbox_pt) {
      line_segs[2] = textbox_pt;
    }
    this.gfx.line(line_segs, thickness, layer.color);
    if (d.style.text_frame == 1) {
      this.gfx.line(
        Polyline.from_BBox(text_bbox, thickness, layer.color)
      );
    }
    if (d.style.text_frame == 2) {
      const radius = text_bbox.w / 2 - text.get_effective_text_thickness() / 1e4 / 2;
      this.gfx.arc(
        text_bbox.center,
        radius,
        Angle.from_degrees(0),
        Angle.from_degrees(360),
        thickness,
        layer.color
      );
    }
    const radial = d.end.sub(d.start);
    const arrow_angle = Angle.from_degrees(27.5);
    const inv_radial_angle = radial.angle.negative();
    const arrow_seg = new Vec2(d.style.arrow_length, 0);
    const arrow_end_pos = inv_radial_angle.add(arrow_angle).rotate_point(arrow_seg);
    const arrow_end_neg = inv_radial_angle.sub(arrow_angle).rotate_point(arrow_seg);
    this.gfx.line(
      [start.add(arrow_end_neg), start, start.add(arrow_end_pos)],
      thickness,
      layer.color
    );
    this.paint_text(text);
  }
  paint_linear(layer, d) {
    const thickness = d.style.thickness ?? 0.2;
    let extension = new Vec2();
    let xbar_start = new Vec2();
    let xbar_end = new Vec2();
    if (d.type == "orthogonal") {
      if (d.orientation == 0) {
        extension = new Vec2(0, d.height);
        xbar_start = d.start.add(extension);
        xbar_end = new Vec2(d.end.x, xbar_start.y);
      } else {
        extension = new Vec2(d.height, 0);
        xbar_start = d.start.add(extension);
        xbar_end = new Vec2(xbar_start.x, d.end.y);
      }
    } else {
      const dimension2 = d.end.sub(d.start);
      if (d.height > 0) {
        extension = new Vec2(-dimension2.y, dimension2.x);
      } else {
        extension = new Vec2(dimension2.y, -dimension2.x);
      }
      const xbar_distance = extension.resize(d.height).multiply(Math.sign(d.height));
      xbar_start = d.start.add(xbar_distance);
      xbar_end = d.end.add(xbar_distance);
    }
    const extension_height = Math.abs(d.height) - d.style.extension_offset + d.style.extension_height;
    let ext_start = d.start.add(extension.resize(d.style.extension_offset));
    let ext_end = ext_start.add(extension.resize(extension_height));
    this.gfx.line([ext_start, ext_end], thickness, layer.color);
    ext_start = d.end.add(extension.resize(d.style.extension_offset));
    ext_end = ext_start.add(extension.resize(extension_height));
    this.gfx.line([ext_start, ext_end], thickness, layer.color);
    this.gfx.line([xbar_start, xbar_end], thickness, layer.color);
    const xbar_angle = xbar_end.sub(xbar_start).angle.negative();
    const arrow_angle = Angle.from_degrees(27.5);
    const arrow_end_pos = xbar_angle.add(arrow_angle).rotate_point(new Vec2(d.style.arrow_length, 0));
    const arrow_end_neg = xbar_angle.sub(arrow_angle).rotate_point(new Vec2(d.style.arrow_length, 0));
    this.gfx.line(
      [
        xbar_start.add(arrow_end_neg),
        xbar_start,
        xbar_start.add(arrow_end_pos)
      ],
      thickness,
      layer.color
    );
    this.gfx.line(
      [
        xbar_end.sub(arrow_end_neg),
        xbar_end,
        xbar_end.sub(arrow_end_pos)
      ],
      thickness,
      layer.color
    );
    this.paint_text(this.make_text(layer, d));
  }
  make_text(layer, d) {
    const pcbtext = new EDAText(d.gr_text.shown_text);
    pcbtext.apply_effects(d.gr_text.effects);
    pcbtext.apply_at(d.gr_text.at);
    pcbtext.attributes.color = layer.color;
    return pcbtext;
  }
  paint_text(text) {
    this.gfx.state.push();
    StrokeFont.default().draw(
      this.gfx,
      text.shown_text,
      text.text_pos,
      text.attributes
    );
    this.gfx.state.pop();
  }
};
var FootprintPainter = class extends BoardItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Footprint];
  }
  static {
    __name(this, "FootprintPainter");
  }
  layers_for(fp) {
    const layers = /* @__PURE__ */ new Set();
    for (const item of fp.items()) {
      const item_layers = this.view_painter.layers_for(item);
      for (const layer of item_layers) {
        layers.add(layer);
      }
    }
    return Array.from(layers.values());
  }
  paint(layer, fp) {
    const matrix = Matrix3.translation(
      fp.at.position.x,
      fp.at.position.y
    ).rotate_self(Angle.deg_to_rad(fp.at.rotation));
    this.gfx.state.push();
    this.gfx.state.multiply(matrix);
    for (const item of fp.items()) {
      const item_layers = this.view_painter.layers_for(item);
      if (layer.name == ":Overlay" /* overlay */ || item_layers.includes(layer.name)) {
        this.view_painter.paint_item(layer, item);
      }
    }
    this.gfx.state.pop();
  }
};
var BoardPainter = class extends DocumentPainter {
  constructor(gfx, layers, theme2) {
    super(gfx, layers, theme2);
    // Used to filter out items by net when highlighting nets. Painters
    // should use this to determine whether to draw or skip the current item.
    this.filter_net = null;
    this.painter_list = [
      new LinePainter(this, gfx),
      new RectPainter(this, gfx),
      new PolyPainter(this, gfx),
      new ArcPainter(this, gfx),
      new CirclePainter(this, gfx),
      new TraceSegmentPainter(this, gfx),
      new TraceArcPainter(this, gfx),
      new ViaPainter(this, gfx),
      new ZonePainter(this, gfx),
      new PadPainter(this, gfx),
      new FootprintPainter(this, gfx),
      new GrTextPainter(this, gfx),
      new FpTextPainter(this, gfx),
      new PropertyTextPainter(this, gfx),
      new DimensionPainter(this, gfx)
    ];
  }
  static {
    __name(this, "BoardPainter");
  }
  paint_net(board, net) {
    const layer = this.layers.overlay;
    this.filter_net = net;
    layer.clear();
    layer.color = Color.white;
    this.gfx.start_layer(layer.name);
    for (const item of board.items()) {
      const painter = this.painter_for(item);
      if (!painter) {
        continue;
      }
      this.paint_item(layer, item);
    }
    layer.graphics = this.gfx.end_layer();
    layer.graphics.composite_operation = "overlay";
    this.filter_net = null;
  }
};

// src/hurt/kicanvas/viewers/schematic/layers.ts
var LayerNames2 = ((LayerNames3) => {
  LayerNames3["interactive"] = ":Interactive";
  LayerNames3["marks"] = ":Marks";
  LayerNames3["symbol_field"] = ":Symbol:Field";
  LayerNames3["label"] = ":Label";
  LayerNames3["junction"] = ":Junction";
  LayerNames3["wire"] = ":Wire";
  LayerNames3["symbol_foreground"] = ":Symbol:Foreground";
  LayerNames3["notes"] = ":Notes";
  LayerNames3["bitmap"] = ":Bitmap";
  LayerNames3["symbol_pin"] = ":Symbol:Pin";
  LayerNames3["symbol_background"] = ":Symbol:Background";
  LayerNames3[LayerNames3["drawing_sheet"] = ":DrawingSheet" /* drawing_sheet */] = "drawing_sheet";
  LayerNames3[LayerNames3["grid"] = ":Grid" /* grid */] = "grid";
  return LayerNames3;
})(LayerNames2 || {});
var LayerSet3 = class extends ViewLayerSet {
  constructor(theme2) {
    super();
    this.theme = theme2;
    for (const name of Object.values(LayerNames2)) {
      this.add(new ViewLayer(this, name));
    }
    this.by_name(":Interactive" /* interactive */).visible = false;
    this.by_name(":Interactive" /* interactive */).interactive = true;
    this.by_name(LayerNames2.drawing_sheet).color = this.theme["worksheet"] ?? Color.white;
  }
  static {
    __name(this, "LayerSet");
  }
  *interactive_layers() {
    yield this.by_name(":Interactive" /* interactive */);
  }
};

// src/hurt/kicanvas/viewers/schematic/painters/base.ts
var BaseSchematicPainter = class extends DocumentPainter {
  static {
    __name(this, "BaseSchematicPainter");
  }
};
var SchematicItemPainter = class extends ItemPainter {
  static {
    __name(this, "SchematicItemPainter");
  }
  get theme() {
    return this.view_painter.theme;
  }
  get is_dimmed() {
    return this.view_painter.current_symbol?.dnp ?? false;
  }
  dim_color(color) {
    color = color.desaturate();
    return color.mix(this.theme.background, 0.5);
  }
  dim_if_needed(color) {
    return this.is_dimmed ? this.dim_color(color) : color;
  }
  determine_stroke(layer, item) {
    const width = item.stroke?.width || this.gfx.state.stroke_width;
    if (width < 0) {
      return { width: 0, color: null };
    }
    const stroke_type = item.stroke?.type ?? "none";
    if (stroke_type == "none") {
      return { width: 0, color: null };
    }
    const default_stroke = layer.name == ":Symbol:Foreground" /* symbol_foreground */ ? this.theme.component_outline : this.theme.note;
    const own = item.stroke?.color;
    const color = this.dim_if_needed(
      own && !own.is_transparent_black ? own : default_stroke
    );
    return { width, color };
  }
  determine_fill(layer, item) {
    const fill_type = item.fill?.type ?? "none";
    if (fill_type == "none") {
      return null;
    }
    if (fill_type == "background" && layer.name != ":Symbol:Background" /* symbol_background */) {
      return null;
    }
    let color;
    switch (fill_type) {
      case "background":
        color = this.theme.component_body;
        break;
      case "outline":
        color = this.theme.component_outline;
        break;
      case "color":
        color = item.fill.color;
        break;
    }
    return this.dim_if_needed(color);
  }
};

// src/hurt/kicanvas/viewers/schematic/painters/label.ts
var LabelPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [];
  }
  static {
    __name(this, "LabelPainter");
  }
  layers_for(item) {
    return [":Label" /* label */];
  }
  paint(layer, l) {
    if (l.effects.hide) {
      return;
    }
    const schtext = new SchText(l.shown_text);
    schtext.apply_at(l.at);
    schtext.apply_effects(l.effects);
    this.after_apply(l, schtext);
    if (l.at.rotation == 0 || l.at.rotation == 180) {
      schtext.text_angle.degrees = 0;
    } else if (l.at.rotation == 90 || l.at.rotation == 270) {
      schtext.text_angle.degrees = 90;
    }
    const pos = schtext.text_pos.add(
      this.get_schematic_text_offset(l, schtext)
    );
    this.gfx.state.push();
    this.gfx.state.stroke = this.color;
    this.gfx.state.fill = this.color;
    StrokeFont.default().draw(
      this.gfx,
      schtext.shown_text,
      pos,
      schtext.attributes
    );
    const shape_pts = this.create_shape(l, schtext);
    if (shape_pts) {
      this.gfx.line(shape_pts, schtext.attributes.stroke_width / 1e4);
    }
    this.gfx.state.pop();
  }
  create_shape(l, schtext) {
    return [];
  }
  get color() {
    return new Color(1, 0, 1, 1);
  }
  after_apply(l, schtext) {
  }
  get_text_offset(schtext) {
    return Math.round(
      DefaultValues.text_offset_ratio * schtext.text_size.x
    );
  }
  get_box_expansion(schtext) {
    return Math.round(
      DefaultValues.label_size_ratio * schtext.text_size.y
    );
  }
  /**
   * The offset between the schematic item's position and the actual text
   * position
   *
   * This takes into account orientation and any additional distance to make
   * the text readable (such as offsetting it from the top of a wire).
   */
  get_schematic_text_offset(l, schtext) {
    const dist = Math.round(
      this.get_text_offset(schtext) + schtext.get_effective_text_thickness()
    );
    if (schtext.text_angle.is_vertical) {
      return new Vec2(-dist, 0);
    } else {
      return new Vec2(0, -dist);
    }
  }
};
var NetLabelPainter = class extends LabelPainter {
  constructor() {
    super(...arguments);
    this.classes = [NetLabel];
  }
  static {
    __name(this, "NetLabelPainter");
  }
  get color() {
    return this.theme.label_local;
  }
};
var GlobalLabelPainter = class extends LabelPainter {
  constructor() {
    super(...arguments);
    this.classes = [GlobalLabel];
  }
  static {
    __name(this, "GlobalLabelPainter");
  }
  get color() {
    return this.theme.label_global;
  }
  get_schematic_text_offset(l, schtext) {
    const label = l;
    const text_height = schtext.text_size.y;
    let horz = this.get_box_expansion(schtext);
    let vert = text_height * 0.0715;
    if (["input", "bidirectional", "tri_state"].includes(label.shape)) {
      horz += text_height * 0.75;
    }
    horz = Math.round(horz);
    vert = Math.round(vert);
    switch (l.at.rotation) {
      case 0:
        return new Vec2(horz, vert);
      case 90:
        return new Vec2(vert, -horz);
      case 180:
        return new Vec2(-horz, vert);
      case 270:
        return new Vec2(vert, horz);
      default:
        throw new Error(`Unexpected label rotation ${l.at.rotation}`);
    }
  }
  /**
   * Creates the label's outline shape
   * Adapted from SCH_GLOBALLABEL::CreateGraphicShape
   */
  create_shape(l, schtext) {
    const label = l;
    const pos = schtext.text_pos;
    const angle = Angle.from_degrees(l.at.rotation + 180);
    const text_height = schtext.text_size.y;
    const margin = this.get_box_expansion(schtext);
    const half_size = text_height / 2 + margin;
    const symbol_length = schtext.get_text_box().w + 2 * margin;
    const stroke_width = schtext.attributes.stroke_width;
    const x = symbol_length + stroke_width + 3;
    const y = half_size + stroke_width + 3;
    let pts = [
      new Vec2(0, 0),
      new Vec2(0, -y),
      new Vec2(-x, -y),
      new Vec2(-x, 0),
      new Vec2(-x, y),
      new Vec2(0, y),
      new Vec2(0, 0)
    ];
    const offset = new Vec2();
    switch (label.shape) {
      case "input":
        offset.x = -half_size;
        pts[0].x += half_size;
        pts[6].x += half_size;
        break;
      case "output":
        pts[3].x -= half_size;
        break;
      case "bidirectional":
      case "tri_state":
        offset.x = -half_size;
        pts[0].x += half_size;
        pts[6].x += half_size;
        pts[3].x -= half_size;
        break;
      default:
        break;
    }
    pts = pts.map((pt) => {
      return pt.add(offset).rotate(angle).add(pos).multiply(1 / 1e4);
    });
    return pts;
  }
};
var HierarchicalLabelPainter = class extends LabelPainter {
  constructor() {
    super(...arguments);
    this.classes = [HierarchicalLabel];
  }
  static {
    __name(this, "HierarchicalLabelPainter");
  }
  get color() {
    return this.theme.label_hier;
  }
  after_apply(l, schtext) {
    schtext.v_align = "center";
  }
  get_schematic_text_offset(l, schtext) {
    const dist = Math.round(
      this.get_text_offset(schtext) + schtext.text_width
    );
    switch (l.at.rotation) {
      case 0:
        return new Vec2(dist, 0);
      case 90:
        return new Vec2(0, -dist);
      case 180:
        return new Vec2(-dist, 0);
      case 270:
        return new Vec2(0, dist);
      default:
        throw new Error(`Unexpected label rotation ${l.at.rotation}`);
    }
  }
  /**
   * Creates the label's outline shape
   * Adapted from SCH_HIERLABEL::CreateGraphicShape and TemplateShape.
   */
  create_shape(label, schtext) {
    const pos = schtext.text_pos;
    const angle = Angle.from_degrees(label.at.rotation);
    const s = schtext.text_width;
    let pts;
    switch (label.shape) {
      case "output":
        pts = [
          new Vec2(0, s / 2),
          new Vec2(s / 2, s / 2),
          new Vec2(s, 0),
          new Vec2(s / 2, -s / 2),
          new Vec2(0, -s / 2),
          new Vec2(0, s / 2)
        ];
        break;
      case "input":
        pts = [
          new Vec2(s, s / 2),
          new Vec2(s / 2, s / 2),
          new Vec2(0, 0),
          new Vec2(s / 2, -s / 2),
          new Vec2(s, -s / 2),
          new Vec2(s, s / 2)
        ];
        break;
      case "bidirectional":
      case "tri_state":
        pts = [
          new Vec2(s / 2, s / 2),
          new Vec2(s, 0),
          new Vec2(s / 2, -s / 2),
          new Vec2(0, 0),
          new Vec2(s / 2, s / 2)
        ];
        break;
      case "passive":
      default:
        pts = [
          new Vec2(0, s / 2),
          new Vec2(s, s / 2),
          new Vec2(s, -s / 2),
          new Vec2(0, -s / 2),
          new Vec2(0, s / 2)
        ];
        break;
    }
    pts = pts.map((pt) => {
      return pt.rotate(angle).add(pos).multiply(1 / 1e4);
    });
    return pts;
  }
};
var DirectiveLabelPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [DirectiveLabel];
  }
  static {
    __name(this, "DirectiveLabelPainter");
  }
  get default_shape_color() {
    return this.theme.netclass_flag;
  }
  get default_property_color() {
    return this.theme.netclass_flag;
  }
  layers_for(item) {
    return [":Label" /* label */];
  }
  paint(layer, item) {
    this.paint_shape(layer, item);
    for (const prop of item.properties) {
      this.paint_property(layer, prop);
    }
  }
  paint_shape(layer, item) {
    const color = item.effects.font.color.is_transparent_black ? this.default_shape_color : item.effects.font.color;
    const pin_length = item.length;
    const symbol_size = 20 * 0.0254;
    this.gfx.state.push();
    this.gfx.state.matrix.translate_self(
      item.at.position.x,
      item.at.position.y
    );
    this.gfx.state.matrix.rotate_self(Angle.from_degrees(item.at.rotation));
    this.gfx.state.stroke = color;
    const shape = item.shape;
    if (shape === "dot") {
      const shape_size = symbol_size * 0.7;
      this.gfx.line([
        new Vec2(0, 0),
        new Vec2(0, -(pin_length - shape_size))
      ]);
      this.gfx.circle(
        new Circle(new Vec2(0, -pin_length), shape_size, color)
      );
    } else if (shape === "round") {
      const shape_size = symbol_size;
      const center = new Vec2(0, -pin_length);
      const width = this.gfx.state.stroke_width;
      this.gfx.line([
        new Vec2(0, 0),
        new Vec2(0, -(pin_length - shape_size))
      ]);
      this.gfx.arc(
        new Arc2(
          center,
          shape_size,
          new Angle(0),
          new Angle(Math.PI * 2),
          width,
          color
        )
      );
    } else if (shape === "diamond") {
      const shape_size = symbol_size;
      const origin_pts = [
        new Vec2(0, 0),
        new Vec2(0, pin_length - shape_size),
        new Vec2(-2 * shape_size, pin_length),
        new Vec2(0, pin_length + shape_size),
        new Vec2(2 * shape_size, pin_length),
        new Vec2(0, pin_length - shape_size),
        new Vec2(0, 0)
      ];
      const pts = origin_pts.map((pt) => {
        return new Vec2(pt.x, -pt.y);
      });
      this.gfx.line(pts);
    } else if (shape === "rectangle") {
      const shape_size = symbol_size * 0.8;
      const origin_pts = [
        new Vec2(0, 0),
        new Vec2(0, pin_length - shape_size),
        new Vec2(-2 * shape_size, pin_length - shape_size),
        new Vec2(-2 * shape_size, pin_length + shape_size),
        new Vec2(2 * shape_size, pin_length + shape_size),
        new Vec2(2 * shape_size, pin_length - shape_size),
        new Vec2(0, pin_length - shape_size),
        new Vec2(0, 0)
      ];
      const pts = origin_pts.map((pt) => {
        return new Vec2(pt.x, -pt.y);
      });
      this.gfx.line(pts);
    }
    this.gfx.state.pop();
  }
  paint_property(layer, prop) {
    const color = prop.effects.font.color.is_transparent_black ? this.default_property_color : prop.effects.font.color;
    const schtext = new SchText(prop.shown_text);
    schtext.apply_at(prop.at);
    schtext.apply_effects(prop.effects);
    if (prop.at.rotation == 0 || prop.at.rotation == 180) {
      schtext.text_angle.degrees = 0;
    } else if (prop.at.rotation == 90 || prop.at.rotation == 270) {
      schtext.text_angle.degrees = 90;
    }
    this.gfx.state.push();
    this.gfx.state.stroke = color;
    this.gfx.state.fill = color;
    StrokeFont.default().draw(
      this.gfx,
      schtext.shown_text,
      schtext.text_pos,
      schtext.attributes
    );
    this.gfx.state.pop();
  }
};

// src/hurt/kicanvas/viewers/schematic/painters/pin.ts
var PinPainter = class _PinPainter extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [PinInstance];
  }
  static {
    __name(this, "PinPainter");
  }
  layers_for(item) {
    return [
      ":Symbol:Pin" /* symbol_pin */,
      ":Symbol:Foreground" /* symbol_foreground */,
      ":Interactive" /* interactive */
    ];
  }
  paint(layer, p) {
    if (p.definition.hide) {
      return;
    }
    const pin = {
      pin: p,
      def: p.definition,
      position: p.definition.at.position.copy(),
      orientation: angle_to_orientation(p.definition.at.rotation)
    };
    const current_symbol_transform = this.view_painter.current_symbol_transform;
    const color = this.dim_if_needed(this.theme.pin);
    _PinPainter.apply_symbol_transformations(pin, current_symbol_transform);
    this.gfx.state.push();
    this.gfx.state.matrix = Matrix3.identity();
    this.gfx.state.stroke = color;
    if (layer.name == ":Symbol:Pin" /* symbol_pin */ || layer.name == ":Interactive" /* interactive */) {
      this.draw_pin_shape(this.gfx, pin);
    }
    if (layer.name == ":Symbol:Foreground" /* symbol_foreground */) {
      this.draw_name_and_number(this.gfx, pin);
    }
    this.gfx.state.pop();
  }
  /**
   * Applies symbol transformation (rotation, position, mirror).
   *
   * KiCad doesn't directly set the transformation for symbol items, instead,
   * it indirectly sets them through individual rotations and transforms.
   * See KiCad's sch_painter.cpp::orientSymbol.
   */
  static apply_symbol_transformations(pin, transforms) {
    for (let i = 0; i < transforms.rotations; i++) {
      this.rotate(pin, new Vec2(0, 0), true);
    }
    if (transforms.mirror_x) {
      this.mirror_vertically(pin, new Vec2(0, 0));
    }
    if (transforms.mirror_y) {
      this.mirror_horizontally(pin, new Vec2(0, 0));
    }
    const parent_pos = transforms.position.multiply(new Vec2(1, -1));
    pin.position = pin.position.add(parent_pos).multiply(new Vec2(1, -1));
  }
  /**
   * Rotate the pin
   *
   * Based on LIB_PIN::Rotate, used by apply_symbol_transformations.
   */
  static rotate(pin, center, ccw = false) {
    const angle = Angle.from_degrees(ccw ? -90 : 90);
    pin.position = angle.rotate_point(pin.position, center);
    if (ccw) {
      switch (pin.orientation) {
        case "right":
          pin.orientation = "up";
          break;
        case "up":
          pin.orientation = "left";
          break;
        case "left":
          pin.orientation = "down";
          break;
        case "down":
          pin.orientation = "right";
          break;
      }
    } else {
      switch (pin.orientation) {
        case "right":
          pin.orientation = "down";
          break;
        case "down":
          pin.orientation = "left";
          break;
        case "left":
          pin.orientation = "up";
          break;
        case "up":
          pin.orientation = "right";
          break;
      }
    }
  }
  static mirror_horizontally(pin, center) {
    pin.position.x -= center.x;
    pin.position.x *= -1;
    pin.position.x += center.x;
    if (pin.orientation == "right") {
      pin.orientation = "left";
    } else if (pin.orientation == "left") {
      pin.orientation = "right";
    }
  }
  static mirror_vertically(pin, center) {
    pin.position.y -= center.y;
    pin.position.y *= -1;
    pin.position.y += center.y;
    if (pin.orientation == "up") {
      pin.orientation = "down";
    } else if (pin.orientation == "down") {
      pin.orientation = "up";
    }
  }
  /**
   * Draws the pin's shape- the pin line along with any additional decoration
   * depending on pin type.
   */
  draw_pin_shape(gfx, pin) {
    const { p0, dir } = PinShapeInternals.stem(
      pin.position,
      pin.orientation,
      pin.def.length
    );
    PinShapeInternals.draw(
      gfx,
      pin.def.type,
      pin.def.shape,
      pin.position,
      p0,
      dir
    );
  }
  /**
   * Draw the pin's name and number, if they're visible.
   */
  draw_name_and_number(gfx, pin) {
    const def = pin.def;
    const libsym = pin.pin.parent.lib_symbol;
    const name = pin.pin.alternate ?? def.name.text;
    const number = def.number.text;
    const pin_length = def.length;
    const hide_pin_names = libsym.pin_names.hide || !name || name == "~";
    const hide_pin_numbers = libsym.pin_numbers.hide || !number || number == "~";
    const pin_thickness = DefaultValues.line_width;
    const pin_name_offset = libsym.pin_names.offset;
    const text_margin = 0.6096 * DefaultValues.text_offset_ratio;
    const num_thickness = def.number.effects.font.thickness || pin_thickness;
    const name_thickness = def.number.effects.font.thickness || pin_thickness;
    let name_placement;
    let num_placement;
    if (pin_name_offset > 0) {
      name_placement = hide_pin_names ? void 0 : PinLabelInternals.place_inside(
        pin_name_offset,
        name_thickness,
        pin_length,
        pin.orientation
      );
      num_placement = hide_pin_numbers ? void 0 : PinLabelInternals.place_above(
        text_margin,
        pin_thickness,
        num_thickness,
        pin_length,
        pin.orientation
      );
    } else {
      name_placement = hide_pin_names ? void 0 : PinLabelInternals.place_above(
        text_margin,
        pin_thickness,
        name_thickness,
        pin_length,
        pin.orientation
      );
      num_placement = hide_pin_numbers ? void 0 : PinLabelInternals.place_below(
        text_margin,
        pin_thickness,
        name_thickness,
        pin_length,
        pin.orientation
      );
    }
    if (name_placement) {
      PinLabelInternals.draw(
        gfx,
        name,
        pin.position,
        name_placement,
        def.name.effects,
        gfx.state.stroke
      );
    }
    if (num_placement) {
      PinLabelInternals.draw(
        gfx,
        number,
        pin.position,
        num_placement,
        def.number.effects,
        this.dim_if_needed(this.theme.pin_number)
      );
    }
  }
};
function angle_to_orientation(angle_deg) {
  switch (angle_deg) {
    case 0:
      return "right";
    case 90:
      return "up";
    case 180:
      return "left";
    case 270:
      return "down";
    default:
      throw new Error(`Unexpected pin angle ${angle_deg}`);
  }
}
__name(angle_to_orientation, "angle_to_orientation");
var PinShapeInternals = {
  stem(position, orientation, length2) {
    const p0 = new Vec2();
    const dir = new Vec2();
    switch (orientation) {
      case "up":
        p0.set(position.x, position.y - length2);
        dir.set(0, 1);
        break;
      case "down":
        p0.set(position.x, position.y + length2);
        dir.set(0, -1);
        break;
      case "left":
        p0.set(position.x - length2, position.y);
        dir.set(1, 0);
        break;
      case "right":
        p0.set(position.x + length2, position.y);
        dir.set(-1, 0);
        break;
    }
    return { p0, dir };
  },
  draw(gfx, electrical_type, shape, position, p0, dir) {
    const radius = DefaultValues.pinsymbol_size;
    const diam = radius * 2;
    const nc_radius = DefaultValues.target_pin_radius;
    if (electrical_type == "no_connect") {
      gfx.line([p0, position]);
      gfx.line([
        position.add(new Vec2(-nc_radius, -nc_radius)),
        position.add(new Vec2(nc_radius, nc_radius))
      ]);
      gfx.line([
        position.add(new Vec2(nc_radius, -nc_radius)),
        position.add(new Vec2(-nc_radius, nc_radius))
      ]);
      return;
    }
    const clock_notch = /* @__PURE__ */ __name(() => {
      if (!dir.y) {
        gfx.line([
          p0.add(new Vec2(0, radius)),
          p0.add(new Vec2(-dir.x * radius, 0)),
          p0.add(new Vec2(0, -radius))
        ]);
      } else {
        gfx.line([
          p0.add(new Vec2(radius, 0)),
          p0.add(new Vec2(0, -dir.y * radius)),
          p0.add(new Vec2(-radius, 0))
        ]);
      }
    }, "clock_notch");
    const low_in_tri = /* @__PURE__ */ __name(() => {
      if (!dir.y) {
        gfx.line([
          p0.add(new Vec2(dir.x, 0).multiply(diam)),
          p0.add(new Vec2(dir.x, -1).multiply(diam)),
          p0
        ]);
      } else {
        gfx.line([
          p0.add(new Vec2(0, dir.y).multiply(diam)),
          p0.add(new Vec2(-1, dir.y).multiply(diam)),
          p0
        ]);
      }
    }, "low_in_tri");
    switch (shape) {
      case "line":
        gfx.line([p0, position]);
        return;
      case "inverted":
        gfx.arc(p0.add(dir.multiply(radius)), radius);
        gfx.line([p0.add(dir.multiply(diam)), position]);
        return;
      case "inverted_clock":
        gfx.arc(p0.add(dir.multiply(radius)), radius);
        gfx.line([p0.add(dir.multiply(diam)), position]);
        clock_notch();
        return;
      case "clock":
        gfx.line([p0, position]);
        clock_notch();
        return;
      case "clock_low":
      case "edge_clock_high":
        gfx.line([p0, position]);
        clock_notch();
        low_in_tri();
        break;
      case "input_low":
        gfx.line([p0, position]);
        low_in_tri();
        break;
      case "output_low":
        gfx.line([p0, position]);
        if (!dir.y) {
          gfx.line([
            p0.sub(new Vec2(0, diam)),
            p0.add(new Vec2(dir.x * diam, 0))
          ]);
        } else {
          gfx.line([
            p0.sub(new Vec2(diam, 0)),
            p0.add(new Vec2(0, dir.y * diam))
          ]);
        }
        break;
      case "non_logic":
        gfx.line([p0, position]);
        gfx.line([
          p0.sub(
            new Vec2(dir.x + dir.y, dir.y - dir.x).multiply(radius)
          ),
          p0.add(
            new Vec2(dir.x + dir.y, dir.y - dir.x).multiply(radius)
          )
        ]);
        gfx.line([
          p0.sub(
            new Vec2(dir.x - dir.y, dir.y + dir.x).multiply(radius)
          ),
          p0.add(
            new Vec2(dir.x - dir.y, dir.y + dir.x).multiply(radius)
          )
        ]);
        break;
    }
  }
};
var PinLabelInternals = {
  /**
   * Handles rotating the label position offset based on the pin's orientation
   */
  orient_label(offset, orientation, h_align, v_align) {
    switch (orientation) {
      case "right":
        break;
      case "left":
        offset.x *= -1;
        if (h_align == "left") {
          h_align = "right";
        }
        break;
      case "up":
        offset = new Vec2(offset.y, -offset.x);
        break;
      case "down":
        offset = new Vec2(offset.y, offset.x);
        if (h_align == "left") {
          h_align = "right";
        }
        break;
    }
    return {
      offset,
      h_align,
      v_align,
      orientation
    };
  },
  /**
   * Places a label inside the symbol body.  Or to put it another way,
   * places it to the left side of a pin that's on the right side of a symbol
   */
  place_inside(label_offset, thickness, pin_length, orientation) {
    const offset = new Vec2(label_offset - thickness / 2 + pin_length, 0);
    return this.orient_label(offset, orientation, "left", "center");
  },
  /**
   * Places a label above the pin
   */
  place_above(text_margin, pin_thickness, text_thickness, pin_length, orientation) {
    const offset = new Vec2(
      pin_length / 2,
      -(text_margin + pin_thickness / 2 + text_thickness / 2)
    );
    return this.orient_label(offset, orientation, "center", "bottom");
  },
  /**
   * Places a label below the pin
   */
  place_below(text_margin, pin_thickness, text_thickness, pin_length, orientation) {
    const offset = new Vec2(
      pin_length / 2,
      text_margin + pin_thickness / 2 + text_thickness / 2
    );
    return this.orient_label(offset, orientation, "center", "top");
  },
  /**
   * Draw a label
   *
   * The placement should be created by calling once of the place_*() methods
   * first.
   *
   */
  draw(gfx, text, position, placement, effects, color) {
    const edatext = new EDAText(text);
    edatext.apply_effects(effects);
    edatext.attributes.h_align = placement.h_align;
    edatext.attributes.v_align = placement.v_align;
    edatext.attributes.color = color;
    edatext.text_pos = position.add(placement.offset).multiply(1e4);
    switch (placement.orientation) {
      case "up":
      case "down":
        edatext.text_angle = Angle.from_degrees(90);
        break;
      case "left":
      case "right":
        edatext.text_angle = Angle.from_degrees(0);
        break;
    }
    StrokeFont.default().draw(
      gfx,
      edatext.shown_text,
      edatext.text_pos,
      edatext.attributes
    );
  }
};

// src/hurt/kicanvas/graphics/null-renderer.ts
var NullRenderLayer = class extends RenderLayer {
  constructor() {
    super(...arguments);
    this.shapes = [];
  }
  static {
    __name(this, "NullRenderLayer");
  }
  dispose() {
    this.clear();
  }
  clear() {
    this.shapes = [];
  }
  render(camera) {
  }
};
var NullRenderer = class extends Renderer {
  static {
    __name(this, "NullRenderer");
  }
  #active_layer;
  constructor() {
    super(null);
  }
  set background_color(color) {
  }
  async setup() {
  }
  async dispose() {
  }
  update_canvas_size() {
  }
  clear_canvas() {
  }
  start_layer(name) {
    this.#active_layer = new NullRenderLayer(this, name);
  }
  end_layer() {
    return this.#active_layer;
  }
  get layers() {
    return [];
  }
  circle(circle_or_center, radius, color) {
    this.#active_layer.shapes.push(
      super.prep_circle(circle_or_center, radius, color)
    );
  }
  arc(arc_or_center, radius, start_angle, end_angle, width, color) {
    this.#active_layer.shapes.push(
      super.prep_arc(
        arc_or_center,
        radius,
        start_angle,
        end_angle,
        width,
        color
      )
    );
  }
  line(line_or_points, width, color) {
    this.#active_layer.shapes.push(
      super.prep_line(line_or_points, width, color)
    );
  }
  polygon(polygon_or_points, color) {
    this.#active_layer.shapes.push(
      super.prep_polygon(polygon_or_points, color)
    );
  }
  remove_layer(layer) {
  }
};

// src/hurt/kicanvas/viewers/schematic/painters/symbol.ts
var LibSymbolPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [LibSymbol];
  }
  static {
    __name(this, "LibSymbolPainter");
  }
  layers_for(item) {
    return [
      ":Symbol:Background" /* symbol_background */,
      ":Symbol:Foreground" /* symbol_foreground */,
      ":Symbol:Field" /* symbol_field */
    ];
  }
  paint(layer, s, body_style = 1) {
    if (![
      ":Symbol:Background" /* symbol_background */,
      ":Symbol:Foreground" /* symbol_foreground */,
      ":Interactive" /* interactive */
    ].includes(layer.name)) {
      return;
    }
    const common_unit = s.units.get(0);
    if (common_unit) {
      this.#paint_unit(layer, common_unit, body_style);
    }
    const si = this.view_painter.current_symbol;
    const symbol_unit = s.units.get(si?.unit || 1);
    if (symbol_unit) {
      this.#paint_unit(layer, symbol_unit, body_style);
    }
  }
  #paint_unit(layer, unit, body_style = 1) {
    for (const sym of unit) {
      if (sym.style > 0 && body_style != sym.style) {
        continue;
      }
      for (const g of sym.drawings) {
        this.view_painter.paint_item(layer, g);
      }
    }
  }
};
var SchematicSymbolPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [SchematicSymbol];
  }
  static {
    __name(this, "SchematicSymbolPainter");
  }
  layers_for(item) {
    const layers = [
      ":Interactive" /* interactive */,
      ":Symbol:Foreground" /* symbol_foreground */,
      ":Symbol:Background" /* symbol_background */,
      ":Symbol:Field" /* symbol_field */,
      ":Symbol:Pin" /* symbol_pin */
    ];
    if (item.dnp) {
      layers.push(":Marks" /* marks */);
    }
    return layers;
  }
  paint(layer, si) {
    if (layer.name == ":Interactive" /* interactive */ && si.lib_symbol.power) {
      return;
    }
    const transform = get_symbol_transform(si);
    this.view_painter.current_symbol = si;
    this.view_painter.current_symbol_transform = transform;
    this.gfx.state.push();
    this.gfx.state.matrix = Matrix3.translation(
      si.at.position.x,
      si.at.position.y
    );
    this.gfx.state.multiply(transform.matrix);
    const body_style = si.convert ?? 1;
    this.view_painter.paint_item(layer, si.lib_symbol, body_style);
    this.gfx.state.pop();
    if ([
      ":Symbol:Pin" /* symbol_pin */,
      ":Symbol:Foreground" /* symbol_foreground */,
      ":Interactive" /* interactive */
    ].includes(layer.name)) {
      for (const pin of si.unit_pins) {
        this.view_painter.paint_item(layer, pin);
      }
    }
    if (layer.name == ":Symbol:Field" /* symbol_field */ || layer.name == ":Interactive" /* interactive */) {
      for (const [_, p] of si.properties) {
        this.view_painter.paint_item(layer, p);
      }
    }
    if (si.dnp && layer.name == ":Marks" /* marks */) {
      const bbox = get_symbol_body_and_pins_bbox(this.theme, si);
      const width = DefaultValues.line_width * 3;
      const color = this.theme.erc_error;
      this.gfx.line([bbox.top_left, bbox.bottom_right], width, color);
      this.gfx.line([bbox.bottom_left, bbox.top_right], width, color);
    }
    this.view_painter.current_symbol = void 0;
    this.view_painter.current_symbol_transform = void 0;
  }
};
function get_symbol_transform(symbol) {
  const zero_deg_matrix = new Matrix3([1, 0, 0, 0, -1, 0, 0, 0, 1]);
  const ninety_deg_matrix = new Matrix3([0, -1, 0, -1, 0, 0, 0, 0, 1]);
  const one_eighty_deg_matrix = new Matrix3([-1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const two_seventy_deg_matrix = new Matrix3([0, 1, 0, 1, 0, 0, 0, 0, 1]);
  let rotations = 0;
  let matrix = zero_deg_matrix;
  if (symbol.at.rotation == 0) {
  } else if (symbol.at.rotation == 90) {
    rotations = 1;
    matrix = ninety_deg_matrix;
  } else if (symbol.at.rotation == 180) {
    rotations = 2;
    matrix = one_eighty_deg_matrix;
  } else if (symbol.at.rotation == 270) {
    rotations = 3;
    matrix = two_seventy_deg_matrix;
  } else {
    throw new Error(`unexpected rotation ${symbol.at.rotation}`);
  }
  if (symbol.mirror == "y") {
    const x1 = matrix.elements[0] * -1;
    const y1 = matrix.elements[3] * -1;
    const x2 = matrix.elements[1];
    const y2 = matrix.elements[4];
    matrix.elements[0] = x1;
    matrix.elements[1] = x2;
    matrix.elements[3] = y1;
    matrix.elements[4] = y2;
  } else if (symbol.mirror == "x") {
    const x1 = matrix.elements[0];
    const y1 = matrix.elements[3];
    const x2 = matrix.elements[1] * -1;
    const y2 = matrix.elements[4] * -1;
    matrix.elements[0] = x1;
    matrix.elements[1] = x2;
    matrix.elements[3] = y1;
    matrix.elements[4] = y2;
  }
  return {
    matrix,
    position: symbol.at.position,
    rotations,
    mirror_x: symbol.mirror == "x",
    mirror_y: symbol.mirror == "y"
  };
}
__name(get_symbol_transform, "get_symbol_transform");
function get_symbol_body_and_pins_bbox(theme2, si) {
  const gfx = new NullRenderer();
  const layerset = new LayerSet3(theme2);
  const painter = new SchematicPainter(gfx, layerset, theme2);
  const layer_names = [
    ":Symbol:Foreground" /* symbol_foreground */,
    ":Symbol:Background" /* symbol_background */,
    ":Symbol:Pin" /* symbol_pin */
  ];
  const bboxes = [];
  for (const layer_name of layer_names) {
    const layer = layerset.by_name(layer_name);
    layer.items.push(si);
    painter.paint_layer(layer);
    bboxes.push(layer.bbox);
  }
  return BBox.combine(bboxes);
}
__name(get_symbol_body_and_pins_bbox, "get_symbol_body_and_pins_bbox");

// src/hurt/kicanvas/viewers/schematic/painter.ts
var RectanglePainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Rectangle];
  }
  static {
    __name(this, "RectanglePainter");
  }
  layers_for(item) {
    return [":Notes" /* notes */];
  }
  paint(layer, r) {
    const pts = [
      r.start,
      new Vec2(r.end.x, r.start.y),
      r.end,
      new Vec2(r.start.x, r.end.y),
      r.start
    ];
    this.#fill(layer, r, pts);
    this.#stroke(layer, r, pts);
  }
  #stroke(layer, r, pts) {
    const { width, color } = this.determine_stroke(layer, r);
    if (!width || !color) {
      return;
    }
    this.gfx.line(
      new Polyline(
        pts,
        r.stroke?.width || this.gfx.state.stroke_width,
        color
      )
    );
  }
  #fill(layer, r, pts) {
    const color = this.determine_fill(layer, r);
    if (!color) {
      return;
    }
    this.gfx.polygon(new Polygon(pts, color));
  }
};
var PolylinePainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Polyline2];
  }
  static {
    __name(this, "PolylinePainter");
  }
  layers_for(item) {
    return [":Notes" /* notes */];
  }
  paint(layer, pl) {
    this.#fill(layer, pl);
    this.#stroke(layer, pl);
  }
  #stroke(layer, pl) {
    const { width, color } = this.determine_stroke(layer, pl);
    if (!width || !color) {
      return;
    }
    const draw_line = /* @__PURE__ */ __name((lines) => {
      this.gfx.line(lines, width, color);
    }, "draw_line");
    StrokePainter.line(pl.pts, width, pl.stroke_params, draw_line);
  }
  #fill(layer, pl) {
    const color = this.determine_fill(layer, pl);
    if (!color) {
      return;
    }
    this.gfx.polygon(new Polygon(pl.pts, color));
  }
};
var RuleAreaPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [RuleArea];
  }
  static {
    __name(this, "RuleAreaPainter");
  }
  layers_for(item) {
    return [":Notes" /* notes */];
  }
  paint(layer, item) {
    const pts = [...item.polyline.pts, item.polyline.pts[0].copy()];
    const fill_color = this.determine_fill(layer, item.polyline);
    if (fill_color) {
      this.gfx.polygon(new Polygon(pts, fill_color));
    }
    const outline_width = item.polyline.stroke?.width || this.gfx.state.stroke_width;
    const outline_color = item.polyline.stroke?.color || this.theme.rule_area;
    if (outline_width && outline_color) {
      const draw_line = /* @__PURE__ */ __name((lines) => {
        this.gfx.line(lines, outline_width, outline_color);
      }, "draw_line");
      StrokePainter.line(
        pts,
        outline_width,
        item.polyline.stroke_params,
        draw_line
      );
    }
  }
};
var WirePainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Wire];
  }
  static {
    __name(this, "WirePainter");
  }
  layers_for(item) {
    return [":Wire" /* wire */];
  }
  paint(layer, w) {
    this.gfx.line(
      new Polyline(w.pts, this.gfx.state.stroke_width, this.theme.wire)
    );
  }
};
var BusPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Bus];
  }
  static {
    __name(this, "BusPainter");
  }
  layers_for(item) {
    return [":Wire" /* wire */];
  }
  paint(layer, w) {
    this.gfx.line(
      new Polyline(
        w.pts,
        DefaultValues.bus_width,
        this.theme.bus
      )
    );
  }
};
var BusEntryPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [BusEntry];
  }
  static {
    __name(this, "BusEntryPainter");
  }
  layers_for(item) {
    return [":Junction" /* junction */];
  }
  paint(layer, be) {
    this.gfx.line(
      new Polyline(
        [be.at.position, be.at.position.add(be.size)],
        DefaultValues.wire_width,
        this.theme.wire
      )
    );
  }
};
var CirclePainter2 = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Circle3];
  }
  static {
    __name(this, "CirclePainter");
  }
  layers_for(item) {
    return [":Notes" /* notes */];
  }
  paint(layer, c) {
    this.#fill(layer, c);
    this.#stroke(layer, c);
  }
  #stroke(layer, c) {
    const { width, color } = this.determine_stroke(layer, c);
    if (!width || !color) {
      return;
    }
    this.gfx.arc(
      new Arc2(
        c.center,
        c.radius,
        new Angle(0),
        new Angle(Math.PI * 2),
        width,
        color
      )
    );
  }
  #fill(layer, c) {
    const color = this.determine_fill(layer, c);
    if (!color) {
      return;
    }
    this.gfx.circle(new Circle(c.center, c.radius, color));
  }
};
var ArcPainter2 = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Arc4];
  }
  static {
    __name(this, "ArcPainter");
  }
  layers_for(item) {
    return [":Notes" /* notes */];
  }
  paint(layer, a) {
    const arc2 = Arc.from_three_points(
      a.start,
      a.mid,
      a.end,
      a.stroke?.width
    );
    this.#fill(layer, a, arc2);
    this.#stroke(layer, a, arc2);
  }
  #stroke(layer, a, arc2) {
    const { width, color } = this.determine_stroke(layer, a);
    if (!width || !color) {
      return;
    }
    this.gfx.arc(
      new Arc2(
        arc2.center,
        arc2.radius,
        arc2.start_angle,
        arc2.end_angle,
        width,
        color
      )
    );
  }
  #fill(layer, a, arc2) {
    const color = this.determine_fill(layer, a);
    if (!color) {
      return;
    }
    this.gfx.polygon(new Polygon(arc2.to_polygon(), color));
  }
};
var JunctionPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Junction];
  }
  static {
    __name(this, "JunctionPainter");
  }
  layers_for(item) {
    return [":Junction" /* junction */];
  }
  paint(layer, j) {
    const color = this.theme.junction;
    this.gfx.circle(
      new Circle(j.at.position, (j.diameter || 1) / 2, color)
    );
  }
};
var NoConnectPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [NoConnect];
  }
  static {
    __name(this, "NoConnectPainter");
  }
  layers_for(item) {
    return [":Junction" /* junction */];
  }
  paint(layer, nc) {
    const color = this.theme.no_connect;
    const width = DefaultValues.line_width;
    const size = DefaultValues.noconnect_size / 2;
    this.gfx.state.push();
    this.gfx.state.matrix.translate_self(
      nc.at.position.x,
      nc.at.position.y
    );
    this.gfx.line(
      new Polyline(
        [new Vec2(-size, -size), new Vec2(size, size)],
        width,
        color
      )
    );
    this.gfx.line(
      new Polyline(
        [new Vec2(size, -size), new Vec2(-size, size)],
        width,
        color
      )
    );
    this.gfx.state.pop();
  }
};
var TextPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Text2];
  }
  static {
    __name(this, "TextPainter");
  }
  layers_for(item) {
    return [":Notes" /* notes */];
  }
  paint(layer, t) {
    if (t.effects.hide || !t.text) {
      return;
    }
    const schtext = new SchText(t.shown_text);
    schtext.apply_at(t.at);
    schtext.apply_effects(t.effects);
    const font_color = t.effects.font.color;
    if (font_color.is_transparent_black) {
      const text_color = this.theme.note;
      schtext.attributes.color = this.dim_if_needed(text_color);
    } else {
      schtext.attributes.color = this.dim_if_needed(font_color);
    }
    this.gfx.state.push();
    StrokeFont.default().draw(
      this.gfx,
      schtext.shown_text,
      schtext.text_pos,
      schtext.attributes
    );
    this.gfx.state.pop();
  }
};
var PropertyPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Property2];
  }
  static {
    __name(this, "PropertyPainter");
  }
  layers_for(item) {
    return [":Symbol:Field" /* symbol_field */, ":Interactive" /* interactive */];
  }
  paint(layer, p) {
    if (p.hide || !p.text) {
      return;
    }
    let color = this.theme.fields;
    if (p.parent instanceof SchematicSheet) {
      color = this.theme.sheet_fields;
    }
    const font_color = p.effects.font.color;
    if (font_color.is_transparent_black) {
      switch (p.name) {
        case "Reference":
          color = this.theme.reference;
          break;
        case "Value":
          color = this.theme.value;
          break;
        case "Sheet name":
          color = this.theme.sheet_name;
          break;
        case "Sheet file":
          color = this.theme.sheet_filename;
          break;
      }
      color = this.dim_if_needed(color);
    } else {
      color = this.dim_if_needed(font_color);
    }
    const parent = p.parent;
    const transform = this.view_painter.current_symbol_transform;
    const matrix = transform?.matrix ?? Matrix3.identity();
    let text = p.shown_text;
    if (p.name == "Reference" && parent.unit) {
      text += parent.unit_suffix;
    }
    const schfield = new SchField(text, {
      position: parent.at.position.multiply(1e4),
      transform: matrix,
      is_symbol: parent instanceof SchematicSymbol
    });
    schfield.apply_effects(p.effects);
    schfield.attributes.angle = Angle.from_degrees(p.at.rotation);
    let rel_position = p.at.position.multiply(1e4).sub(schfield.parent.position);
    rel_position = matrix.inverse().transform(rel_position);
    rel_position = rel_position.add(schfield.parent.position);
    schfield.text_pos = rel_position;
    const orient = schfield.draw_rotation;
    const bbox = schfield.bounding_box;
    const pos = bbox.center;
    schfield.attributes.angle = orient;
    schfield.attributes.h_align = "center";
    schfield.attributes.v_align = "center";
    schfield.attributes.stroke_width = schfield.get_effective_text_thickness(
      DefaultValues.line_width * 1e4
    );
    schfield.attributes.color = color;
    const bbox_pts = Matrix3.scaling(1e-4, 1e-4).transform_all([
      bbox.top_left,
      bbox.top_right,
      bbox.bottom_right,
      bbox.bottom_left,
      bbox.top_left
    ]);
    if (layer.name == ":Interactive" /* interactive */) {
      this.gfx.line(new Polyline(Array.from(bbox_pts), 0.1, Color.white));
    } else {
      this.gfx.state.push();
      StrokeFont.default().draw(
        this.gfx,
        schfield.shown_text,
        pos,
        schfield.attributes
      );
      this.gfx.state.pop();
    }
  }
};
var LibTextPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [LibText];
  }
  static {
    __name(this, "LibTextPainter");
  }
  layers_for(item) {
    return [":Symbol:Foreground" /* symbol_foreground */];
  }
  paint(layer, lt) {
    if (lt.effects.hide || !lt.text) {
      return;
    }
    const current_symbol_transform = this.view_painter.current_symbol_transform;
    const libtext = new LibText2(lt.shown_text);
    libtext.apply_effects(lt.effects);
    libtext.apply_at(lt.at);
    libtext.apply_symbol_transformations(current_symbol_transform);
    libtext.attributes.color = this.dim_if_needed(
      this.theme.component_outline
    );
    const pos = libtext.world_pos;
    libtext.attributes.v_align = "center";
    this.gfx.state.push();
    this.gfx.state.matrix = Matrix3.identity();
    StrokeFont.default().draw(
      this.gfx,
      libtext.shown_text,
      pos,
      libtext.attributes
    );
    this.gfx.state.pop();
  }
  paint_debug(bbox) {
    this.gfx.line(
      Polyline.from_BBox(
        bbox.scale(1 / 1e4),
        0.127,
        new Color(0, 0, 1, 1)
      )
    );
    this.gfx.circle(
      new Circle(
        bbox.center.multiply(1 / 1e4),
        0.2,
        new Color(0, 1, 0, 1)
      )
    );
  }
};
var SchematicSheetPainter = class extends SchematicItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [SchematicSheet];
  }
  static {
    __name(this, "SchematicSheetPainter");
  }
  layers_for(item) {
    return [
      ":Interactive" /* interactive */,
      ":Label" /* label */,
      ":Symbol:Foreground" /* symbol_foreground */,
      ":Symbol:Background" /* symbol_background */,
      ":Symbol:Field" /* symbol_field */
    ];
  }
  paint(layer, ss) {
    const outline_color = this.theme.sheet;
    const fill_color = this.theme.sheet_background;
    const bbox = new BBox(
      ss.at.position.x,
      ss.at.position.y,
      ss.size.x,
      ss.size.y
    );
    if (layer.name == ":Interactive" /* interactive */) {
      this.gfx.polygon(Polygon.from_BBox(bbox.grow(3), fill_color));
    }
    if (layer.name == ":Symbol:Background" /* symbol_background */) {
      this.gfx.polygon(Polygon.from_BBox(bbox, fill_color));
    }
    if (layer.name == ":Symbol:Foreground" /* symbol_foreground */) {
      this.gfx.line(
        Polyline.from_BBox(
          bbox,
          this.gfx.state.stroke_width,
          outline_color
        )
      );
    }
    if (layer.name == ":Symbol:Field" /* symbol_field */) {
      for (const property of ss.properties.values()) {
        this.view_painter.paint_item(layer, property);
      }
    }
    if (layer.name == ":Label" /* label */) {
      for (const pin of ss.pins) {
        const label = new HierarchicalLabel();
        label.at = pin.at.copy();
        label.effects = pin.effects;
        label.text = pin.name;
        label.shape = pin.shape;
        switch (label.at.rotation) {
          case 0:
            label.at.rotation = 180;
            break;
          case 180:
            label.at.rotation = 0;
            break;
          case 90:
            label.at.rotation = 270;
            break;
          case 270:
            label.at.rotation = 90;
            break;
        }
        if (pin.shape == "input") {
          label.shape = "output";
        } else if (pin.shape == "output") {
          label.shape = "input";
        }
        this.view_painter.paint_item(layer, label);
      }
    }
  }
};
var SchematicPainter = class extends BaseSchematicPainter {
  static {
    __name(this, "SchematicPainter");
  }
  constructor(gfx, layers, theme2) {
    super(gfx, layers, theme2);
    this.painter_list = [
      new RectanglePainter(this, gfx),
      new PolylinePainter(this, gfx),
      new RuleAreaPainter(this, gfx),
      new WirePainter(this, gfx),
      new BusPainter(this, gfx),
      new BusEntryPainter(this, gfx),
      new CirclePainter2(this, gfx),
      new ArcPainter2(this, gfx),
      new JunctionPainter(this, gfx),
      new NoConnectPainter(this, gfx),
      new TextPainter(this, gfx),
      new LibTextPainter(this, gfx),
      new PinPainter(this, gfx),
      new LibSymbolPainter(this, gfx),
      new PropertyPainter(this, gfx),
      new SchematicSymbolPainter(this, gfx),
      new NetLabelPainter(this, gfx),
      new DirectiveLabelPainter(this, gfx),
      new GlobalLabelPainter(this, gfx),
      new HierarchicalLabelPainter(this, gfx),
      new SchematicSheetPainter(this, gfx)
    ];
  }
};

// src/hurt/kicanvas/viewers/drawing-sheet/painter.ts
function offset_point(sheet, point, anchor, constrain = true) {
  const tl = sheet.top_left;
  const tr = sheet.top_right;
  const bl = sheet.bottom_left;
  const br = sheet.bottom_right;
  const bbox = sheet.margin_bbox;
  switch (anchor) {
    case "ltcorner":
      point = tl.add(point);
      break;
    case "rbcorner":
      point = br.sub(point);
      break;
    case "lbcorner":
      point = bl.add(new Vec2(point.x, -point.y));
      break;
    case "rtcorner":
      point = tr.add(new Vec2(-point.x, point.y));
      break;
  }
  if (constrain && !bbox.contains_point(point)) {
    return;
  }
  return point;
}
__name(offset_point, "offset_point");
var LinePainter2 = class extends ItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Line2];
  }
  static {
    __name(this, "LinePainter");
  }
  layers_for(item) {
    return [":DrawingSheet" /* drawing_sheet */];
  }
  paint(layer, l) {
    const sheet = l.parent;
    const [incrx, incry] = [l.incrx ?? 0, l.incry ?? 0];
    for (let i = 0; i < l.repeat; i++) {
      const offset = new Vec2(incrx * i, incry * i);
      const [start, end] = [
        offset_point(
          sheet,
          l.start.position.add(offset),
          l.start.anchor
        ),
        offset_point(sheet, l.end.position.add(offset), l.start.anchor)
      ];
      if (!start || !end) {
        return;
      }
      this.gfx.line(
        new Polyline(
          [start, end],
          l.linewidth || sheet.setup.linewidth,
          layer.color
        )
      );
    }
  }
};
var RectPainter2 = class extends ItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [Rect2];
  }
  static {
    __name(this, "RectPainter");
  }
  layers_for(item) {
    return [":DrawingSheet" /* drawing_sheet */];
  }
  paint(layer, r) {
    const sheet = r.parent;
    const [incrx, incry] = [r.incrx ?? 0, r.incry ?? 0];
    for (let i = 0; i < r.repeat; i++) {
      const offset = new Vec2(incrx * i, incry * i);
      const [start, end] = [
        offset_point(
          sheet,
          r.start.position.add(offset),
          r.start.anchor,
          i > 0
        ),
        offset_point(
          sheet,
          r.end.position.add(offset),
          r.end.anchor,
          i > 0
        )
      ];
      if (!start || !end) {
        return;
      }
      const bbox = BBox.from_points([start, end]);
      this.gfx.line(
        Polyline.from_BBox(
          bbox,
          r.linewidth || sheet.setup.linewidth,
          layer.color
        )
      );
    }
  }
};
var TbTextPainter = class extends ItemPainter {
  constructor() {
    super(...arguments);
    this.classes = [TbText];
  }
  static {
    __name(this, "TbTextPainter");
  }
  layers_for(item) {
    return [":DrawingSheet" /* drawing_sheet */];
  }
  paint(layer, t) {
    const edatext = new EDAText(t.shown_text);
    edatext.h_align = "left";
    edatext.v_align = "center";
    edatext.text_angle = Angle.from_degrees(t.rotate);
    switch (t.justify) {
      case "center":
        edatext.h_align = "center";
        edatext.v_align = "center";
        break;
      case "left":
        edatext.h_align = "left";
        break;
      case "right":
        edatext.h_align = "right";
        break;
      case "top":
        edatext.v_align = "top";
        break;
      case "bottom":
        edatext.v_align = "bottom";
        break;
    }
    edatext.attributes.bold = t.font?.bold ?? false;
    edatext.attributes.italic = t.font?.italic ?? false;
    edatext.attributes.color = layer.color;
    edatext.attributes.size = (t.font?.size ?? t.parent.setup.textsize).multiply(1e4);
    edatext.attributes.stroke_width = (t.font?.linewidth ?? t.parent.setup.textlinewidth) * 1e4;
    const [incrx, incry] = [t.incrx ?? 0, t.incry ?? 0];
    for (let i = 0; i < t.repeat; i++) {
      const offset = new Vec2(incrx * i, incry * i);
      const pos = offset_point(
        t.parent,
        t.pos.position.add(offset),
        t.pos.anchor
      );
      if (!pos) {
        return;
      }
      if (t.incrlabel && t.text.length == 1) {
        const incr = t.incrlabel * i;
        const chrcode = t.text.charCodeAt(0);
        if (chrcode >= "0".charCodeAt(0) && chrcode <= "9".charCodeAt(0)) {
          edatext.text = `${incr + chrcode - "0".charCodeAt(0)}`;
        } else {
          edatext.text = String.fromCharCode(chrcode + incr);
        }
      }
      edatext.text_pos = pos?.multiply(1e4);
      this.gfx.state.push();
      StrokeFont.default().draw(
        this.gfx,
        edatext.shown_text,
        edatext.text_pos,
        edatext.attributes
      );
      this.gfx.state.pop();
    }
  }
};
var DrawingSheetPainter = class extends DocumentPainter {
  static {
    __name(this, "DrawingSheetPainter");
  }
  constructor(gfx, layers, theme2) {
    super(gfx, layers, theme2);
    this.painter_list = [
      new LinePainter2(this, gfx),
      new RectPainter2(this, gfx),
      new TbTextPainter(this, gfx)
    ];
  }
  *paintable_layers() {
    yield this.layers.by_name(":DrawingSheet" /* drawing_sheet */);
  }
};

// src/hurt/kicanvas/nets.ts
var EPS = 1e-3;
var Union = class {
  constructor() {
    this.parent = [];
  }
  static {
    __name(this, "Union");
  }
  add() {
    this.parent.push(this.parent.length);
    return this.parent.length - 1;
  }
  find(a) {
    while (this.parent[a] !== a) {
      this.parent[a] = this.parent[this.parent[a]];
      a = this.parent[a];
    }
    return a;
  }
  join(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
};
function onSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(
    0,
    Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)
  );
  return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y) < EPS;
}
__name(onSegment, "onSegment");
var key = /* @__PURE__ */ __name((p) => `${Math.round(p.x * 1e3)},${Math.round(p.y * 1e3)}`, "key");
function schematicNets(pages) {
  const uf = new Union();
  const names = /* @__PURE__ */ new Map();
  const pinsOf = /* @__PURE__ */ new Map();
  const globals = /* @__PURE__ */ new Map();
  const sheetPins = /* @__PURE__ */ new Map();
  const hierLabels = [];
  const perPage = [];
  const named = /* @__PURE__ */ __name((node, text, rank) => {
    const list = names.get(node);
    if (list) list.push({ text, rank });
    else names.set(node, [{ text, rank }]);
  }, "named");
  const global = /* @__PURE__ */ __name((node, text, rank = 3) => {
    const other = globals.get(text);
    if (other === void 0) globals.set(text, node);
    else uf.join(other, node);
    named(node, text, rank);
  }, "global");
  for (const page of pages) {
    const { sch } = page;
    sch.update_hierarchical_data(page.path || void 0);
    const items = /* @__PURE__ */ new Map();
    const pins = [];
    const wires = [];
    const points = [];
    const locals = /* @__PURE__ */ new Map();
    const prefix = page.names.length ? `/${page.names.join("/")}/` : "/";
    const lines = sch.bus_entries.length ? sch.wires : [...sch.wires, ...sch.buses];
    for (const wire of lines) {
      const node = uf.add();
      items.set(wire, node);
      for (let i = 1; i < wire.pts.length; i++)
        wires.push({ node, a: wire.pts[i - 1], b: wire.pts[i] });
      const first2 = wire.pts[0];
      const last = wire.pts[wire.pts.length - 1];
      if (first2) points.push({ node, at: first2, kind: "end" });
      if (last) points.push({ node, at: last, kind: "end" });
    }
    for (const junction of sch.junctions) {
      const node = uf.add();
      items.set(junction, node);
      points.push({ node, at: junction.at.position, kind: "junction" });
    }
    for (const label of sch.net_labels) {
      const node = uf.add();
      items.set(label, node);
      points.push({ node, at: label.at.position, kind: "label" });
      const text = label.shown_text;
      const other = locals.get(text);
      if (other === void 0) locals.set(text, node);
      else uf.join(other, node);
      named(node, prefix + text, 2);
    }
    for (const label of sch.global_labels) {
      const node = uf.add();
      items.set(label, node);
      points.push({ node, at: label.at.position, kind: "label" });
      global(node, label.shown_text, 4);
    }
    for (const label of sch.hierarchical_labels) {
      const node = uf.add();
      items.set(label, node);
      points.push({ node, at: label.at.position, kind: "label" });
      hierLabels.push({ path: page.path, name: label.shown_text, node });
      named(node, prefix + label.shown_text, 1);
    }
    for (const sheet of sch.sheets) {
      for (const pin of sheet.pins) {
        const node = uf.add();
        items.set(pin, node);
        points.push({ node, at: pin.at.position, kind: "sheetpin" });
        sheetPins.set(`${page.path}/${sheet.uuid}|${pin.name}`, node);
      }
    }
    let part = -1;
    for (const symbol of sch.symbols.values()) {
      part++;
      let lib;
      let transform;
      try {
        lib = symbol.lib_symbol;
        transform = get_symbol_transform(symbol);
      } catch {
        continue;
      }
      const ref = symbol.reference;
      const power = lib.power;
      for (const pin of symbol.unit_pins) {
        let def;
        try {
          def = pin.definition;
        } catch {
          continue;
        }
        if (!def) continue;
        const info = {
          pin,
          def,
          position: def.at.position.copy(),
          orientation: "right"
        };
        PinPainter.apply_symbol_transformations(info, transform);
        const node = uf.add();
        items.set(pin, node);
        points.push({ node, at: info.position, kind: "pin" });
        if (power) {
          if (def.type === "power_in")
            global(node, symbol.value || def.name.text);
        } else {
          if (def.hide && def.type === "power_in" && def.name.text)
            global(node, def.name.text);
          pinsOf.set(node, [
            {
              ref,
              number: def.number.text,
              name: def.name.text && def.name.text !== "~" ? def.name.text : ""
            }
          ]);
          pins.push({
            part,
            number: def.number.text,
            name: def.name.text && def.name.text !== "~" && def.name.text !== def.number.text ? def.name.text : void 0,
            x: info.position.x,
            y: info.position.y,
            node
          });
        }
      }
    }
    const byPoint = /* @__PURE__ */ new Map();
    for (const p of points) {
      const k = key(p.at);
      const other = byPoint.get(k);
      if (other === void 0) byPoint.set(k, p.node);
      else uf.join(other, p.node);
      if (p.kind === "end" || p.kind === "pin") continue;
      for (const w of wires)
        if (w.node !== p.node && onSegment(p.at, w.a, w.b))
          uf.join(w.node, p.node);
    }
    perPage.push({ items, pins });
  }
  for (const label of hierLabels) {
    const sheetPin = sheetPins.get(`${label.path}|${label.name}`);
    if (sheetPin !== void 0) uf.join(sheetPin, label.node);
  }
  const best = /* @__PURE__ */ new Map();
  const depthOf = /* @__PURE__ */ __name((text) => text.split("/").length, "depthOf");
  for (const [node, list] of names) {
    const root = uf.find(node);
    for (const n of list) {
      const current = best.get(root);
      const depth = depthOf(n.text);
      if (!current || n.rank > current.rank || n.rank === current.rank && (depth < current.depth || depth === current.depth && n.text < current.text))
        best.set(root, { ...n, depth });
    }
  }
  const pinNames = /* @__PURE__ */ new Map();
  const pinCount = /* @__PURE__ */ new Map();
  for (const [node, list] of pinsOf) {
    const root = uf.find(node);
    for (const p of list) {
      pinCount.set(root, (pinCount.get(root) ?? 0) + 1);
      const name = p.name && p.name !== p.number ? p.name : "";
      const text = `Net-(${p.ref}-${name || `Pad${p.number}`})`;
      const lone = `unconnected-(${p.ref}-${name ? `${name}-` : ""}Pad${p.number})`;
      const named2 = Boolean(name);
      const current = pinNames.get(root);
      if (!current || !current.named && named2 || current.named === named2 && text < current.text)
        pinNames.set(root, { text, lone, named: named2 });
    }
  }
  const nets = [];
  const netIndex = /* @__PURE__ */ new Map();
  const netOf = /* @__PURE__ */ __name((node) => {
    const root = uf.find(node);
    let index = netIndex.get(root);
    if (index === void 0) {
      index = nets.length;
      const pin = pinNames.get(root);
      nets.push(
        best.get(root)?.text ?? (pin && (pinCount.get(root) === 1 ? pin.lone : pin.text)) ?? `Net-${index}`
      );
      netIndex.set(root, index);
    }
    return index;
  }, "netOf");
  const sheets = perPage.map(({ items, pins }) => {
    const out = /* @__PURE__ */ new Map();
    for (const [item, node] of items) out.set(item, netOf(node));
    return {
      items: out,
      pins: pins.map(({ node, ...pin }) => ({
        ...pin,
        net: netOf(node)
      }))
    };
  });
  return { nets, sheets };
}
__name(schematicNets, "schematicNets");

// src/hurt/kicanvas/legacy.ts
var KICAD6_BOARD = 20211014;
function tokenize3(text) {
  const root = [];
  const stack = [root];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === "(") {
      const list = [];
      stack[stack.length - 1].push(list);
      stack.push(list);
      i++;
    } else if (c === ")") {
      if (stack.length > 1) stack.pop();
      i++;
    } else if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      stack[stack.length - 1].push(text.slice(i, j + 1));
      i = j + 1;
    } else if (c === " " || c === "\n" || c === "\r" || c === "	") {
      i++;
    } else {
      let j = i;
      while (j < n && !' \n\r	()"'.includes(text[j])) j++;
      stack[stack.length - 1].push(text.slice(i, j));
      i = j;
    }
  }
  return root;
}
__name(tokenize3, "tokenize");
function serialize(node) {
  return typeof node === "string" ? node : `(${node.map(serialize).join(" ")})`;
}
__name(serialize, "serialize");
var quote = /* @__PURE__ */ __name((token) => typeof token !== "string" || token.startsWith('"') ? token : `"${token.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`, "quote");
var head = /* @__PURE__ */ __name((node) => Array.isArray(node) ? node[0] : void 0, "head");
var child = /* @__PURE__ */ __name((node, name) => node.find((c) => Array.isArray(c) && c[0] === name), "child");
var num = /* @__PURE__ */ __name((token) => Number(token), "num");
var fmt = /* @__PURE__ */ __name((v) => String(Math.round(v * 1e6) / 1e6), "fmt");
function arc(node) {
  const start = child(node, "start");
  const end = child(node, "end");
  const angle = child(node, "angle");
  if (!start || !end || !angle) return;
  const cx = num(start[1]);
  const cy = num(start[2]);
  const sx = num(end[1]);
  const sy = num(end[2]);
  const a = num(angle[1]) * Math.PI / 180;
  const at = /* @__PURE__ */ __name((t) => {
    const dx = sx - cx;
    const dy = sy - cy;
    return [
      cx + dx * Math.cos(t) - dy * Math.sin(t),
      cy + dx * Math.sin(t) + dy * Math.cos(t)
    ];
  }, "at");
  const [mx, my] = at(a / 2);
  const [ex, ey] = at(a);
  const rest = node.filter((c) => c !== start && c !== end && c !== angle);
  node.length = 0;
  node.push(
    rest[0],
    ["start", fmt(sx), fmt(sy)],
    ["mid", fmt(mx), fmt(my)],
    ["end", fmt(ex), fmt(ey)],
    ...rest.slice(1)
  );
}
__name(arc, "arc");
function dimension(node) {
  const layer = child(node, "layer");
  const width = child(node, "width");
  const out = [];
  const text = child(node, "gr_text");
  if (text) out.push(text);
  for (const name of [
    "feature1",
    "feature2",
    "crossbar",
    "arrow1a",
    "arrow1b",
    "arrow2a",
    "arrow2b"
  ]) {
    const pts = child(child(node, name) ?? [], "pts");
    const xy = (pts ?? []).filter((p) => head(p) === "xy");
    for (let i = 1; i < xy.length; i++)
      out.push([
        "gr_line",
        ["start", xy[i - 1][1], xy[i - 1][2]],
        ["end", xy[i][1], xy[i][2]],
        ...layer ? [layer] : [],
        ...width ? [width] : []
      ]);
  }
  return out;
}
__name(dimension, "dimension");
function upgrade(node, zoneLayer) {
  const name = node[0];
  if (name === "module") {
    node[0] = "footprint";
    node[1] = quote(node[1]);
  } else if (name === "pad" || name === "gr_text" || name === "net_name")
    node[1] = quote(node[1]);
  else if (name === "fp_text") node[2] = quote(node[2]);
  else if (name === "net" && node.length >= 3) node[2] = quote(node[2]);
  else if (name === "host") node[0] = "generator";
  else if (name === "page") node[0] = "paper";
  else if (name === "gr_arc" || name === "fp_arc") arc(node);
  else if (name === "filled_polygon" && zoneLayer && !child(node, "layer"))
    node.splice(1, 0, zoneLayer);
  const layer = name === "zone" ? child(node, "layer") : void 0;
  for (let i = 0; i < node.length; i++) {
    const c = node[i];
    if (!Array.isArray(c)) continue;
    if (c[0] === "model" || c[0] === "net_class") {
      node.splice(i--, 1);
      continue;
    }
    if (c[0] === "dimension") {
      const parts = dimension(c);
      node.splice(i, 1, ...parts);
      i += parts.length - 1;
      for (const p of parts) if (Array.isArray(p)) upgrade(p);
      continue;
    }
    upgrade(c, layer ?? zoneLayer);
  }
}
__name(upgrade, "upgrade");
function boardVersion(text) {
  return Number(/\(version\s+(\d+)\)/.exec(text.slice(0, 400))?.[1] ?? 0);
}
__name(boardVersion, "boardVersion");
function upgradeBoard(text) {
  const root = tokenize3(text)[0];
  if (!Array.isArray(root) || root[0] !== "kicad_pcb") return text;
  const version = child(root, "version");
  if (version) version[1] = String(KICAD6_BOARD);
  upgrade(root);
  return serialize(root);
}
__name(upgradeBoard, "upgradeBoard");

// src/hurt/kicanvas/extract.ts
var RecordLayer = class extends RenderLayer {
  static {
    __name(this, "RecordLayer");
  }
  dispose() {
  }
  clear() {
  }
  render() {
  }
};
var Recorder = class extends Renderer {
  constructor() {
    super(null);
    this.sink = null;
    this.#layer = null;
  }
  static {
    __name(this, "Recorder");
  }
  #layer;
  set background_color(_color) {
  }
  async setup() {
  }
  async dispose() {
  }
  update_canvas_size() {
  }
  clear_canvas() {
  }
  start_layer(name) {
    this.#layer = new RecordLayer(this, name);
  }
  end_layer() {
    return this.#layer;
  }
  get layers() {
    return [];
  }
  remove_layer() {
  }
  circle(circle_or_center, radius, color) {
    const c = super.prep_circle(circle_or_center, radius, color);
    this.sink?.({
      shape: {
        t: "circle",
        x: c.center.x,
        y: c.center.y,
        r: c.radius,
        w: 0
      },
      color: c.color || Color.transparent_black,
      fill: true
    });
  }
  arc(arc_or_center, radius, start_angle, end_angle, width, color) {
    super.prep_arc(
      arc_or_center,
      radius,
      start_angle,
      end_angle,
      width,
      color
    );
  }
  line(line_or_points, width, color) {
    const l = super.prep_line(line_or_points, width, color);
    if (l.points.length < 2) return;
    this.sink?.({
      shape: { t: "line", pts: flat(l.points), w: l.width },
      color: l.color || Color.transparent_black,
      fill: false
    });
  }
  polygon(polygon_or_points, color) {
    const p = super.prep_polygon(polygon_or_points, color);
    if (p.points.length < 3) return;
    this.sink?.({
      shape: { t: "poly", rings: [flat(p.points)] },
      color: p.color || Color.transparent_black,
      fill: true
    });
  }
};
function flat(points) {
  const out = new Float64Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    out[i * 2] = points[i].x;
    out[i * 2 + 1] = points[i].y;
  }
  return out;
}
__name(flat, "flat");
function emptyBounds() {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}
__name(emptyBounds, "emptyBounds");
function growShape(b, shape) {
  const add = /* @__PURE__ */ __name((x, y, pad) => {
    b.minX = Math.min(b.minX, x - pad);
    b.minY = Math.min(b.minY, y - pad);
    b.maxX = Math.max(b.maxX, x + pad);
    b.maxY = Math.max(b.maxY, y + pad);
  }, "add");
  if (shape.t === "circle") add(shape.x, shape.y, shape.r + shape.w / 2);
  else if (shape.t === "line")
    for (let i = 0; i < shape.pts.length; i += 2)
      add(shape.pts[i], shape.pts[i + 1], shape.w / 2);
  else
    for (const ring of shape.rings)
      for (let i = 0; i < ring.length; i += 2)
        add(ring[i], ring[i + 1], 0);
}
__name(growShape, "growShape");
var SKIPPED_LAYER = /NetName$|^:(Anchors|Grid|Overlay|Markers|DrawingSheet)$/;
var HOLE_LAYER = /^:(Pad:Holes|NonPlatedHoles|Via:Holes|.*:BBViaHoles)$/;
var HOLE_WALL_LAYER = /^:(Pad:HoleWalls|Via:HoleWalls|.*:BBViaHoleWalls)$/;
function boardLayer(name) {
  if (name === ":Pads:Front") return boardLayer("F.Cu");
  if (name === ":Pads:Back") return boardLayer("B.Cu");
  const zone = /^:(.+\.Cu):Zones$/.exec(name);
  if (zone) return boardLayer(zone[1]);
  if (name.startsWith(":")) return null;
  const side = name.startsWith("F.") ? "top" : name.startsWith("B.") ? "bottom" : /^In\d+\.Cu$/.test(name) ? "inner" : "none";
  let kind = "user";
  if (name.endsWith(".Cu")) kind = "copper";
  else if (name.endsWith(".Mask")) kind = "mask";
  else if (name.endsWith(".Paste")) kind = "paste";
  else if (name.endsWith(".SilkS")) kind = "silk";
  else if (name.endsWith(".Adhes")) kind = "adhesive";
  else if (name.endsWith(".Fab")) kind = "fab";
  else if (name.endsWith(".CrtYd")) kind = "courtyard";
  else if (name === "Edge.Cuts") kind = "edge";
  else if (name === "Margin") kind = "margin";
  return { name, kind, side };
}
__name(boardLayer, "boardLayer");
var TaggingBoardPainter = class extends BoardPainter {
  constructor() {
    super(...arguments);
    this.stack = [];
  }
  static {
    __name(this, "TaggingBoardPainter");
  }
  paint_item(layer, item, ...rest) {
    this.stack.push(item);
    try {
      super.paint_item(layer, item, ...rest);
    } finally {
      this.stack.pop();
    }
  }
};
function footprintProps(fp) {
  const props = [];
  for (const [name, prop] of Object.entries(fp.properties ?? {})) {
    if (name === "Reference" || name === "Value" || name.startsWith("ki_") || !prop?.value)
      continue;
    if (/^\$\{[^}]+\}$/.test(prop.value.trim())) continue;
    props.push([name, prop.value]);
  }
  if (fp.descr && !props.some(([name]) => name === "Description"))
    props.push(["Description", fp.descr]);
  const attr = fp.attr;
  const type = attr?.smd ? "SMD" : attr?.through_hole ? "Through hole" : "";
  if (type) props.push(["Type", type]);
  if (attr?.exclude_from_bom) props.push(["Excluded from BOM", "yes"]);
  if (attr?.board_only) props.push(["Board only", "yes"]);
  props.push(["Pads", String(fp.pads.length)]);
  return props;
}
__name(footprintProps, "footprintProps");
function readBoard(pcb, title) {
  const gfx = new Recorder();
  const layerSet = new LayerSet(pcb, kicad_default_default.board);
  const painter = new TaggingBoardPainter(gfx, layerSet, kicad_default_default.board);
  const layers = [];
  const layerIndex = /* @__PURE__ */ new Map();
  const items = [];
  const holes = [];
  const parts = [];
  const partIndex = /* @__PURE__ */ new Map();
  const nets = [];
  const netByName = /* @__PURE__ */ new Map();
  const numbered = /* @__PURE__ */ new Map();
  const bounds = emptyBounds();
  for (const net of pcb.nets)
    if (net.name) numbered.set(net.number, net.name);
  const netOf = /* @__PURE__ */ __name((value) => {
    let name;
    if (typeof value === "number") name = numbered.get(value);
    else if (typeof value === "string") name = value;
    else if (value && typeof value === "object") {
      const net = value;
      name = typeof net.name === "string" && net.name ? net.name : typeof net.number === "string" ? net.number : typeof net.number === "number" ? numbered.get(net.number) : void 0;
    }
    if (!name) return void 0;
    name = unescape_string(name);
    let index = netByName.get(name);
    if (index === void 0) {
      index = nets.length;
      nets.push(name);
      netByName.set(name, index);
    }
    return index;
  }, "netOf");
  for (const fp of pcb.footprints) {
    partIndex.set(fp, parts.length);
    const bbox = fp.bbox;
    parts.push({
      ref: fp.reference || "",
      value: fp.value || void 0,
      footprint: fp.library_link || void 0,
      side: fp.layer === "B.Cu" ? "bottom" : "top",
      x: fp.at.position.x,
      y: fp.at.position.y,
      rotation: fp.at.rotation ?? 0,
      props: footprintProps(fp),
      bbox: bbox ? { minX: bbox.x, minY: bbox.y, maxX: bbox.x2, maxY: bbox.y2 } : void 0
    });
  }
  const layerFor = /* @__PURE__ */ __name((name) => {
    let index = layerIndex.get(name);
    if (index !== void 0) return index;
    const layer = boardLayer(name);
    if (!layer) return -1;
    index = layerIndex.get(layer.name);
    if (index === void 0) {
      index = layers.length;
      layers.push(layer);
      layerIndex.set(layer.name, index);
    }
    layerIndex.set(name, index);
    return index;
  }, "layerFor");
  for (const l of pcb.layers) layerFor(l.canonical_name);
  const context = /* @__PURE__ */ __name(() => {
    let part;
    let pad;
    let net;
    let kind = "graphic";
    let via;
    for (const item of painter.stack) {
      if (item instanceof Footprint)
        part = partIndex.get(item);
      else if (item instanceof Pad) {
        pad = item;
        kind = "pad";
        net = item.net;
      } else if (item instanceof Via) {
        via = item;
        kind = "via";
        net = item.net;
      } else if (item instanceof LineSegment || item instanceof ArcSegment) {
        kind = "track";
        net = item.net;
      } else if (item instanceof Zone) {
        kind = "zone";
        net = item.net_name || item.net;
      } else if (item instanceof GrText || item instanceof FpText || item instanceof SymbolProperty) {
        kind = "text";
      }
    }
    return {
      part,
      pad,
      via,
      kind,
      net: net === 0 ? void 0 : netOf(net)
    };
  }, "context");
  let current = "";
  gfx.sink = ({ shape }) => {
    if (SKIPPED_LAYER.test(current) || HOLE_WALL_LAYER.test(current))
      return;
    const ctx = context();
    if (HOLE_LAYER.test(current)) {
      const plated = !current.startsWith(":NonPlated");
      const reach = ctx.pad ? Math.max(ctx.pad.size.x, ctx.pad.size.y) / 2 : ctx.via ? ctx.via.size / 2 : 0;
      const hole = shape.t === "circle" ? { x: shape.x, y: shape.y, r: shape.r, plated } : shape.t === "line" && shape.pts.length >= 4 ? {
        x: shape.pts[0],
        y: shape.pts[1],
        x2: shape.pts[shape.pts.length - 2],
        y2: shape.pts[shape.pts.length - 1],
        r: shape.w / 2,
        plated
      } : { x: 0, y: 0, r: 0, plated };
      if (hole.r <= 0) return;
      if (ctx.via) {
        hole.via = true;
        hole.reach = reach;
      } else if (plated && reach > hole.r) hole.reach = reach;
      if (ctx.part !== void 0) hole.part = ctx.part;
      if (ctx.pad) hole.pad = ctx.pad.number;
      if (ctx.net !== void 0) hole.net = ctx.net;
      holes.push(hole);
      growShape(bounds, shape);
      return;
    }
    const layer = layerFor(current);
    if (layer < 0) return;
    const item = { layer, kind: ctx.kind, shape };
    if (ctx.kind === "graphic" && layers[layer].kind === "copper")
      item.kind = "graphic";
    if (ctx.net !== void 0) item.net = ctx.net;
    if (ctx.part !== void 0) item.part = ctx.part;
    if (ctx.pad) item.pad = ctx.pad.number;
    items.push(item);
    if (layers[layer].kind === "edge" || layers[layer].kind === "copper")
      growShape(bounds, shape);
  };
  for (const item of pcb.items()) {
    const p = painter.painter_for(item);
    if (!p) continue;
    for (const name of p.layers_for(item))
      layerSet.by_name(name)?.items.push(item);
  }
  for (const layer of layerSet.in_display_order()) {
    current = layer.name;
    if (SKIPPED_LAYER.test(current) || HOLE_WALL_LAYER.test(current))
      continue;
    gfx.start_layer(layer.name);
    for (const item of layer.items) painter.paint_item(layer, item);
    gfx.end_layer();
  }
  if (!Number.isFinite(bounds.minX))
    for (const item of items) growShape(bounds, item.shape);
  return {
    title,
    layers,
    items,
    holes,
    parts,
    nets,
    bounds,
    thickness: pcb.general?.thickness,
    notes: []
  };
}
__name(readBoard, "readBoard");
var SCHEMATIC_SKIPPED = /^:(Grid|Overlay|Markers|Interactive)/;
var TaggingSchematicPainter = class extends SchematicPainter {
  constructor() {
    super(...arguments);
    this.stack = [];
  }
  static {
    __name(this, "TaggingSchematicPainter");
  }
  paint_item(layer, item, ...rest) {
    this.stack.push(item);
    try {
      super.paint_item(layer, item, ...rest);
    } finally {
      this.stack.pop();
    }
  }
};
function visible(layer) {
  try {
    return layer.visible;
  } catch {
    return true;
  }
}
__name(visible, "visible");
function role(layerName) {
  if (/Wire/i.test(layerName)) return "wire";
  if (/Bus/i.test(layerName)) return "bus";
  if (/Junction/i.test(layerName)) return "junction";
  if (/Label/i.test(layerName)) return "label";
  if (/Pin/i.test(layerName)) return "pin";
  if (/Symbol/i.test(layerName)) return "symbol";
  if (/Sheet/i.test(layerName)) return "sheet";
  if (/DrawingSheet/i.test(layerName)) return "frame";
  if (/Note/i.test(layerName)) return "note";
  return "text";
}
__name(role, "role");
function readSheet(sch, sheetPath, name, parent, nets) {
  sch.update_hierarchical_data(sheetPath || void 0);
  const gfx = new Recorder();
  gfx.state.stroke_width = DefaultValues.line_width;
  const layerSet = new LayerSet3(kicad_default_default.schematic);
  const painter = new TaggingSchematicPainter(gfx, layerSet, kicad_default_default.schematic);
  const shapes = [];
  const symbols = [];
  const symbolIndex = /* @__PURE__ */ new Map();
  const children = [];
  const sheetBounds = /* @__PURE__ */ new Map();
  const bounds = emptyBounds();
  for (const symbol of sch.symbols.values()) {
    symbolIndex.set(symbol, symbols.length);
    const props = [];
    for (const [key2, prop] of symbol.properties)
      if (prop.text && !prop.hide) props.push([key2, prop.text]);
    symbols.push({
      ref: symbol.reference || "",
      value: symbol.value || void 0,
      bbox: emptyBounds(),
      props
    });
  }
  let current = "";
  gfx.sink = ({ shape, color, fill }) => {
    if (color.is_transparent_black || color.a === 0) return;
    let symbol;
    let sheet;
    let net;
    for (const item of painter.stack) {
      if (item instanceof SchematicSymbol)
        symbol = symbolIndex.get(item);
      else if (item instanceof SchematicSheet)
        sheet = item;
      net = nets?.items.get(item) ?? net;
    }
    const css = color.to_css();
    const out = fill && shape.t !== "line" ? { shape, color: css, fill: css, role: role(current) } : { shape, color: css, role: role(current) };
    if (net !== void 0) out.net = net;
    if (symbol !== void 0) {
      out.part = symbol;
      growShape(symbols[symbol].bbox, shape);
    }
    if (sheet) {
      let b = sheetBounds.get(sheet);
      if (!b) sheetBounds.set(sheet, b = emptyBounds());
      growShape(b, shape);
    }
    shapes.push(out);
    growShape(bounds, shape);
  };
  for (const item of sch.items()) {
    const p = painter.painter_for(item);
    if (!p) continue;
    for (const layerName of p.layers_for(item))
      layerSet.by_name(layerName)?.items.push(item);
  }
  for (const layer of layerSet.in_display_order()) {
    current = layer.name;
    if (SCHEMATIC_SKIPPED.test(current) || !visible(layer)) continue;
    gfx.start_layer(layer.name);
    for (const item of layer.items) painter.paint_item(layer, item);
    gfx.end_layer();
  }
  const drawingSheet = DrawingSheet.default();
  drawingSheet.document = sch;
  current = ":DrawingSheet";
  const sheetLayer = layerSet.by_name(":DrawingSheet");
  if (sheetLayer) {
    const before = shapes.length;
    new DrawingSheetPainter(gfx, layerSet, kicad_default_default.schematic).paint(
      drawingSheet
    );
    for (let i = before; i < shapes.length; i++) shapes[i].role = "frame";
  }
  const paper = sch.paper?.width && sch.paper.height ? { width: sch.paper.width, height: sch.paper.height } : null;
  if (paper) {
    bounds.minX = Math.min(bounds.minX, 0);
    bounds.minY = Math.min(bounds.minY, 0);
    bounds.maxX = Math.max(bounds.maxX, paper.width);
    bounds.maxY = Math.max(bounds.maxY, paper.height);
  }
  for (const sub of sch.sheets) {
    const at = sub.at?.position;
    const size = sub.size;
    const bbox = at && size ? {
      minX: at.x,
      minY: at.y,
      maxX: at.x + size.x,
      maxY: at.y + size.y
    } : sheetBounds.get(sub) ?? emptyBounds();
    children.push({
      path: `${sheetPath}/${sub.uuid}`,
      link: {
        bbox,
        sheet: -1,
        name: sub.sheetname ?? sub.sheetfile ?? "Sheet"
      }
    });
  }
  return {
    sheet: {
      name,
      parent,
      path: sheetPath,
      file: sch.filename,
      paper,
      shapes,
      symbols,
      pins: nets?.pins ?? [],
      links: children.map((c) => c.link),
      bounds
    },
    children
  };
}
__name(readSheet, "readSheet");
var MemoryFileSystem = class {
  constructor(files) {
    this.files = files;
  }
  static {
    __name(this, "MemoryFileSystem");
  }
  *list() {
    yield* this.files.keys();
  }
  async setup() {
  }
  async get(path) {
    const text = this.files.get(path);
    if (text === void 0) throw new Error(`Missing ${path}`);
    return new File([text], path);
  }
  async has(path) {
    return this.files.has(path);
  }
  async download() {
  }
};
async function readSchematic(project, title) {
  const pages = [...project.pages()].filter((p) => p.type === "schematic");
  if (pages.length === 0) return null;
  const sheets = [];
  const byPath = /* @__PURE__ */ new Map();
  const pending = [];
  const root = project.root_schematic_page ?? pages[0];
  const ordered = [root, ...pages.filter((p) => p !== root)];
  const parentOf = /* @__PURE__ */ new Map();
  const docs = ordered.filter((p) => p.document instanceof KicadSch);
  const pageByPath = new Map(docs.map((p) => [p.sheet_path, p]));
  const namesOf = /* @__PURE__ */ __name((page) => {
    if (page === root || page.sheet_path.split("/").filter(Boolean).length <= 1)
      return [];
    const up = pageByPath.get(
      page.sheet_path.slice(0, page.sheet_path.lastIndexOf("/"))
    );
    return [
      ...up && up !== page ? namesOf(up) : [],
      page.name ?? page.filename
    ];
  }, "namesOf");
  let connected = null;
  try {
    connected = schematicNets(
      docs.map((p) => ({
        sch: p.document,
        path: p.sheet_path,
        names: namesOf(p)
      }))
    );
  } catch (e) {
    console.warn("[fart] schematic nets", e);
  }
  for (const page of docs) {
    const doc = page.document;
    const parent = parentOf.get(page.sheet_path) ?? -1;
    const { sheet, children } = readSheet(
      doc,
      page.sheet_path,
      page === root ? "Root" : page.name ?? page.filename,
      parent,
      connected?.sheets[docs.indexOf(page)]
    );
    const index = sheets.length;
    sheet.name = page === root ? doc.filename.replace(/\.kicad_sch$/, "") : page.name ?? page.filename;
    sheets.push(sheet);
    byPath.set(page.sheet_path, index);
    for (const child2 of children) {
      parentOf.set(child2.path, index);
      pending.push({ ...child2, from: index });
    }
  }
  for (const { path, link, from } of pending) {
    const target = byPath.get(path);
    if (target !== void 0) {
      link.sheet = target;
      if (sheets[target].parent < 0 && target !== from)
        sheets[target].parent = from;
    }
  }
  for (const sheet of sheets)
    sheet.links = sheet.links.filter((l) => l.sheet >= 0);
  return { title, sheets, nets: connected?.nets ?? [], notes: [] };
}
__name(readSchematic, "readSchematic");
async function extractKiCad(sources) {
  const files = new Map(
    sources.map((s) => {
      const version = s.name.endsWith(".kicad_pcb") ? boardVersion(s.text) : 0;
      return [
        s.name,
        version > 0 && version < KICAD6_BOARD ? upgradeBoard(s.text) : s.text
      ];
    })
  );
  const project = new Project();
  await project.load(new MemoryFileSystem(files));
  const pcb = [...project.boards()][0];
  const title = (pcb?.filename ?? sources[0]?.name ?? "Design").replace(
    /\.kicad_(pcb|sch|pro)$/,
    ""
  );
  return {
    board: pcb ? readBoard(pcb, title) : null,
    schematic: await readSchematic(project, title)
  };
}
__name(extractKiCad, "extractKiCad");
function strokeText(text, x, y, options) {
  const lines = [];
  const attrs = new TextAttributes();
  const scale = 1e4;
  attrs.size = new Vec2(options.size * scale, options.size * scale);
  attrs.stroke_width = (options.thickness ?? options.size / 8) * scale;
  attrs.h_align = options.h ?? "left";
  attrs.v_align = options.v ?? "bottom";
  attrs.angle = Angle.from_degrees(options.angle ?? 0);
  attrs.mirrored = options.mirror ?? false;
  attrs.italic = options.italic ?? false;
  attrs.multiline = text.includes("\n");
  const gfx = new Recorder();
  gfx.sink = ({ shape }) => {
    if (shape.t === "line") lines.push(shape.pts);
  };
  gfx.state.push();
  gfx.state.matrix = Matrix3.identity();
  StrokeFont.default().draw(gfx, text, new Vec2(x * scale, y * scale), attrs);
  gfx.state.pop();
  return lines;
}
__name(strokeText, "strokeText");
export {
  extractKiCad,
  strokeText
};
