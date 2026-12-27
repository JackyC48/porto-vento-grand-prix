/* Keeps the game smooth on slower machines by drawing fewer pixels, and sharp on quick ones by drawing more. */
(function (root) {
  'use strict';
  const GP = root.GP;
  const SLOW = 1 / 49, GOOD = 1 / 56, CRAWL = 1 / 18, LEAST = 0.65, WINDOW = 0.8;

  class Quality {
    // most is the sharpest picture worth drawing here, in pixels per page pixel.
    constructor(most) {
      this.ratio = this.most = most; this.shadows = true;
      this.limit = SLOW;                       // average frame time that counts as too slow
      this.time = this.count = this.worst = this.calm = 0;
      this.wait = 5; this.trying = ''; this.fell = null;
    }

    setMost(most) { this.most = most; this.ratio = Math.min(this.ratio, most); }

    // Call once a frame with the seconds since the last one. Returns true when the picture has to be set up again.
    frame(seconds) {
      if (!(seconds > 0) || seconds >= 1) return false;               // the page was in the background
      this.time += seconds; this.count++; this.worst = Math.max(this.worst, seconds);
      if (this.time < WINDOW || this.count < 4) return false;
      const mean = (this.time - this.worst) / (this.count - 1);       // a single hiccup says nothing about the pace
      this.time = this.count = this.worst = 0;
      if (mean > this.limit) return this.less(mean);
      this.fell = null;
      if (++this.calm > 3) this.trying = '';
      return mean <= Math.max(GOOD, this.limit * 0.9) && this.calm >= this.wait && this.more();
    }

    more() {
      if (this.ratio >= this.most && this.shadows) return false;
      this.calm = 0;
      if (this.ratio < this.most) { this.trying = 'ratio'; this.ratio = Math.min(this.most, this.ratio * 1.12); }
      else { this.trying = 'shadows'; this.shadows = true; }
      return true;
    }

    less(mean) {
      const failed = this.trying, least = Math.min(LEAST, this.most);
      if (failed) this.wait = Math.min(this.wait * 2, 150);         // the last step up was too much, so wait longer next time
      this.trying = ''; this.calm = 0;
      if (failed === 'shadows') { this.shadows = false; return true; }
      if (mean > CRAWL) {                                             // far too slow for small steps
        this.fell = null;
        if (this.ratio > least) { this.ratio = least; return true; }
        if (this.shadows) { this.shadows = false; return true; }
        return false;
      }
      if (!this.fell) this.fell = { ratio: this.ratio, mean, steps: 0 };
      if (this.fell.steps === 3 && mean > this.fell.mean * 0.92) {
        // Fewer pixels did not help, so something else sets the pace, such as a battery saver. Keep the good picture.
        this.ratio = this.fell.ratio; this.limit = mean * 1.25; this.fell = null;
        return true;
      }
      this.fell.steps++;
      if (this.ratio > least) { this.ratio = Math.max(least, this.ratio * 0.84); return true; }
      if (this.shadows && mean > 1 / 36) { this.shadows = false; return true; }
      return false;
    }
  }

  GP.Quality = Quality;
})(typeof window !== 'undefined' ? window : globalThis);
