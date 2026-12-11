(() => {
  'use strict';

  const CONFIG = {
    viewBoxWidth: 2500,
    viewBoxHeight: 33836.3,
    copyHeight: 6766.16,
    numCopies: 5,
    // Base flow speed when scrolling gently
    baseSpeed: 50,
    // Maximum speed cap so it never looks rushed or frantic, even on rapid flicks
    maxSpeed: 1050,
    // Dynamic acceleration responsiveness factor
    speedMultiplier: 0.5,
  };

  function initBgGraphAnimation() {
    const svg = document.querySelector('.bg-canvas__svg');
    if (!svg || svg.dataset.graphAnimInit === 'true') return;
    svg.dataset.graphAnimInit = 'true';

    // Respect OS reduced-motion preference
    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reducedMotionQuery.matches) return;

    const spinePaths = Array.from(svg.querySelectorAll('.dark-spine'));
    const branchPaths = Array.from(svg.querySelectorAll('.dark-branch'));
    const darkNodes = Array.from(svg.querySelectorAll('path.st2'));

    if (!spinePaths.length) return;

    const PULSE_LENGTH = 1;

    /**
     * Helper to prepare an SVG path for progressive stroke-dash drawing
     */
    function preparePath(pathEl) {
      const length = pathEl.getTotalLength();
      pathEl.style.strokeDasharray = `${length} ${length}`;
      pathEl.style.strokeDashoffset = `${length}`;

      const pulseEl = pathEl.cloneNode(false);
      pulseEl.removeAttribute('id');
      pulseEl.classList.remove('dark-spine', 'dark-branch');
      pulseEl.classList.add('bg-canvas__pulse');
      pulseEl.style.strokeDasharray = `${PULSE_LENGTH} ${length + PULSE_LENGTH}`;
      pulseEl.style.strokeDashoffset = `${PULSE_LENGTH}`;
      pathEl.after(pulseEl);

      return {
        el: pathEl,
        pulseEl,
        length,
        currentDist: 0,
        targetDist: 0,
        nodes: [],
      };
    }

    function updatePulse(chain, prevDist, nextDist) {
      if (!chain.pulseEl) return;
      const isMoving = Math.abs(nextDist - prevDist) > 0.1 && nextDist > 0 && nextDist < chain.length;
      if (isMoving) {
        const pulseOffset = -(nextDist - PULSE_LENGTH);
        chain.pulseEl.style.strokeDashoffset = `${pulseOffset.toFixed(1)}`;
        chain.pulseEl.classList.add('is-pulsing');
      } else {
        chain.pulseEl.classList.remove('is-pulsing');
      }
    }

    // 1. Prepare Spine Chains (one per repetition copy, running vertically)
    let cumulativeSpineDist = 0;
    const spineChainList = spinePaths.map((el, copyIdx) => {
      const prep = preparePath(el);
      prep.copyIdx = copyIdx;
      prep.startDist = cumulativeSpineDist;
      prep.endDist = cumulativeSpineDist + prep.length;
      cumulativeSpineDist = prep.endDist;
      return prep;
    });

    const totalSpineLength = cumulativeSpineDist;

    // Build dense (length -> Y) lookup table for each spine chain for exact viewport tracking
    spineChainList.forEach((chain) => {
      const lut = [];
      const steps = 140;
      const stepDist = chain.length / steps;
      for (let s = 0; s <= steps; s++) {
        const l = s * stepDist;
        const pt = chain.el.getPointAtLength(l);
        lut.push({ dist: l, y: pt.y });
      }
      chain.lut = lut;
    });

    // 2. Prepare Branch Chains (triggered only when their Y position enters the viewport)
    const BRANCH_TRIGGER_LOCAL_Y = 340;

    const branchChainList = branchPaths.map((el, copyIdx) => {
      const prep = preparePath(el);
      prep.copyIdx = copyIdx;
      prep.triggerSvgY = copyIdx * CONFIG.copyHeight + BRANCH_TRIGGER_LOCAL_Y;
      prep.triggered = false;
      return prep;
    });

    // 3. Map each dark node (path.st2) to the nearest path and its exact trigger length
    const nodeCoordRegex = /M\s*([0-9.-]+)\s*,\s*([0-9.-]+)/;

    darkNodes.forEach((nodeEl) => {
      const dAttr = nodeEl.getAttribute('d') || '';
      const match = nodeCoordRegex.exec(dAttr);
      if (!match) return;

      const localX = parseFloat(match[1]);
      const localY = parseFloat(match[2]);

      const repGroup = nodeEl.closest('[id^="repetition-"], [id^="seam-"]');
      let copyIdx = 0;
      if (repGroup) {
        const id = repGroup.id;
        const numMatch = id.match(/[0-9]+/);
        if (numMatch) copyIdx = Math.max(0, parseInt(numMatch[0], 10) - 1);
      }

      const spineChain = spineChainList[copyIdx];
      const branchChain = branchChainList[copyIdx];

      let bestChain = null;
      let bestDist = 0;
      let minDistanceSq = Infinity;

      function testPath(chain) {
        if (!chain) return;
        const total = chain.length;
        const samples = 80;
        const step = total / samples;

        let bestT = 0;
        for (let i = 0; i <= samples; i++) {
          const sDist = i * step;
          const pt = chain.el.getPointAtLength(sDist);
          const distSq = (localX - pt.x) * (localX - pt.x) + (localY - pt.y) * (localY - pt.y);
          if (distSq < minDistanceSq) {
            minDistanceSq = distSq;
            bestT = sDist;
            bestChain = chain;
          }
        }

        let low = Math.max(0, bestT - step);
        let high = Math.min(total, bestT + step);
        for (let iter = 0; iter < 10; iter++) {
          const mid1 = low + (high - low) / 3;
          const mid2 = high - (high - low) / 3;
          const p1 = chain.el.getPointAtLength(mid1);
          const p2 = chain.el.getPointAtLength(mid2);
          const d1 = (localX - p1.x) * (localX - p1.x) + (localY - p1.y) * (localY - p1.y);
          const d2 = (localX - p2.x) * (localX - p2.x) + (localY - p2.y) * (localY - p2.y);
          if (d1 < d2) {
            high = mid2;
          } else {
            low = mid1;
          }
        }
        const finalT = (low + high) / 2;
        const finalPt = chain.el.getPointAtLength(finalT);
        const finalDistSq = (localX - finalPt.x) * (localX - finalPt.x) + (localY - finalPt.y) * (localY - finalPt.y);

        if (finalDistSq < minDistanceSq) {
          minDistanceSq = finalDistSq;
          bestDist = finalT;
          bestChain = chain;
        }
      }

      testPath(spineChain);
      testPath(branchChain);

      if (bestChain && minDistanceSq < 400) {
        bestChain.nodes.push({
          el: nodeEl,
          triggerDist: bestDist,
          activated: false,
        });
      }
    });

    // 4. Viewport tracking with dynamic speed-coupling (capped & natural)
    let spineGlobalTargetDist = 0;
    let spineGlobalCurrentDist = 0;
    let maxReachedSvgBottomY = 0;
    let rafId = null;
    let lastTimestamp = null;

    function computeSpineTargetForSvgY(svgY) {
      if (svgY <= 0) return 0;
      if (svgY >= CONFIG.viewBoxHeight) return totalSpineLength;

      const copyIndex = Math.min(CONFIG.numCopies - 1, Math.floor(svgY / CONFIG.copyHeight));
      const localY = svgY - copyIndex * CONFIG.copyHeight;
      const spineChain = spineChainList[copyIndex];

      let target = copyIndex * (totalSpineLength / CONFIG.numCopies);

      const lut = spineChain.lut;
      let localTargetDist = 0;

      for (let i = 0; i < lut.length - 1; i++) {
        const p1 = lut[i];
        const p2 = lut[i + 1];

        if (p2.y <= localY) {
          localTargetDist = Math.max(localTargetDist, p2.dist);
        } else if (p1.y <= localY) {
          const dy = p2.y - p1.y;
          const frac = dy > 0.001 ? (localY - p1.y) / dy : 1;
          const distInterp = p1.dist + Math.max(0, Math.min(1, frac)) * (p2.dist - p1.dist);
          localTargetDist = Math.max(localTargetDist, distInterp);
        }
      }

      return target + localTargetDist;
    }

    function updateViewportTarget() {
      const rect = svg.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const scale = Math.max(
        rect.width / CONFIG.viewBoxWidth,
        rect.height / CONFIG.viewBoxHeight
      );

      const visibleBottomCssPx = window.innerHeight - rect.top;
      const currentBottomSvgY = Math.max(0, Math.min(CONFIG.viewBoxHeight, (visibleBottomCssPx / scale) + 60));

      if (currentBottomSvgY > maxReachedSvgBottomY) {
        maxReachedSvgBottomY = currentBottomSvgY;

        // 1. Target length of spine grows directly with scroll position
        const newSpineTarget = computeSpineTargetForSvgY(currentBottomSvgY);
        if (newSpineTarget > spineGlobalTargetDist) {
          spineGlobalTargetDist = newSpineTarget;
        }

        // 2. Trigger horizontal branches that have entered the viewport
        branchChainList.forEach((branch) => {
          if (!branch.triggered && maxReachedSvgBottomY >= branch.triggerSvgY) {
            branch.triggered = true;
            branch.targetDist = branch.length;
          }
        });

        startLoop();
      }
    }

    // 5. Render active stroke offsets and trigger nodes
    function renderSpine(globalDist) {
      spineChainList.forEach((chain) => {
        let chainDist = 0;
        if (globalDist >= chain.endDist) {
          chainDist = chain.length;
        } else if (globalDist > chain.startDist) {
          chainDist = globalDist - chain.startDist;
        }

        const prevDist = chain.currentDist;
        chain.currentDist = chainDist;
        const offset = Math.max(0, chain.length - chainDist);
        chain.el.style.strokeDashoffset = `${offset.toFixed(1)}`;
        updatePulse(chain, prevDist, chainDist);

        // Activate reached nodes
        chain.nodes.forEach((node) => {
          if (!node.activated && chainDist >= node.triggerDist) {
            node.activated = true;
            node.el.classList.add('is-active');
          }
        });
      });
    }

    function renderBranch(chain, delta) {
      const prevDist = chain.currentDist;
      chain.currentDist = Math.min(chain.targetDist, chain.currentDist + delta);
      const offset = Math.max(0, chain.length - chain.currentDist);
      chain.el.style.strokeDashoffset = `${offset.toFixed(1)}`;
      updatePulse(chain, prevDist, chain.currentDist);

      chain.nodes.forEach((node) => {
        if (!node.activated && chain.currentDist >= node.triggerDist) {
          node.activated = true;
          node.el.classList.add('is-active');
        }
      });
    }

    // 6. Balanced Animation Frame Loop
    function tick(timestamp) {
      if (lastTimestamp === null) {
        lastTimestamp = timestamp;
      }
      const dt = Math.min(0.064, (timestamp - lastTimestamp) / 1000);
      lastTimestamp = timestamp;

      let stillAnimating = false;

      // Distance remaining to reach target
      const spineGap = spineGlobalTargetDist - spineGlobalCurrentDist;

      if (spineGap > 0.5) {
        // Dynamic speed: starts at comfortable baseSpeed and scales gently with scroll distance,
        // but is strictly capped at maxSpeed (1050px/sec) so it never becomes too fast
        const dynamicSpeed = Math.min(
          CONFIG.maxSpeed,
          CONFIG.baseSpeed + spineGap * CONFIG.speedMultiplier
        );
        const spineStep = Math.min(spineGap, dynamicSpeed * dt);

        spineGlobalCurrentDist += spineStep;
        renderSpine(spineGlobalCurrentDist);

        if (spineGlobalTargetDist - spineGlobalCurrentDist > 0.5) {
          stillAnimating = true;
        }
      } else {
        spineGlobalCurrentDist = spineGlobalTargetDist;
        renderSpine(spineGlobalCurrentDist);
      }

      // Advance branches proportionately and comfortably
      branchChainList.forEach((branch) => {
        if (branch.triggered && branch.currentDist < branch.targetDist) {
          const branchGap = branch.targetDist - branch.currentDist;
          const branchSpeed = Math.min(
            350,
            (CONFIG.baseSpeed + branchGap * CONFIG.speedMultiplier) * 0.45
          );
          const branchStep = Math.min(branchGap, branchSpeed * dt);

          renderBranch(branch, branchStep);
          if (branch.targetDist - branch.currentDist > 0.5) {
            stillAnimating = true;
          }
        }
      });

      if (stillAnimating) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = null;
        lastTimestamp = null;
      }
    }

    function startLoop() {
      if (rafId === null) {
        lastTimestamp = null;
        rafId = window.requestAnimationFrame(tick);
      }
    }

    // 7. Scroll & Resize Observers (passive, immediate)
    let scrollScheduled = false;
    function onScrollOrResize() {
      if (!scrollScheduled) {
        scrollScheduled = true;
        window.requestAnimationFrame(() => {
          scrollScheduled = false;
          updateViewportTarget();
        });
      }
    }

    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });

    // Initial check on load
    updateViewportTarget();
  }

  // 8. Navigation ScrollSpy
  function initNavScrollSpy() {
    const navLinks = Array.from(document.querySelectorAll('.site-header__nav a[href^="#"]'));
    if (!navLinks.length) return;

    const navScroller =
      document.querySelector('.site-header__nav .header-scroller') ||
      document.querySelector('.site-header__nav ul');

    function centerActiveNavLink(link) {
      if (!navScroller || window.innerWidth > 480) return;
      const li = link.closest('li') || link;
      const targetScrollLeft = li.offsetLeft - (navScroller.clientWidth / 2) + (li.offsetWidth / 2);
      navScroller.scrollTo({
        left: Math.max(0, targetScrollLeft),
        behavior: 'smooth',
      });
    }

    function setActive(activeId) {
      navLinks.forEach((link) => {
        const isMatch = link.getAttribute('href') === activeId;
        if (isMatch) {
          link.setAttribute('aria-current', 'true');
          link.classList.add('is-active');
          centerActiveNavLink(link);
        } else {
          link.removeAttribute('aria-current');
          link.classList.remove('is-active');
        }
      });
    }

    function checkTop() {
      if (window.scrollY < 120) {
        setActive(navLinks[0].getAttribute('href'));
        return true;
      }
      return false;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (checkTop()) return;
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActive(`#${entry.target.id}`);
          }
        });
      },
      {
        rootMargin: '-20% 0px -65% 0px',
        threshold: 0,
      }
    );

    navLinks.forEach((link) => {
      const targetId = link.getAttribute('href');
      if (targetId && targetId !== '#') {
        const sec = document.querySelector(targetId);
        if (sec) observer.observe(sec);
      }
    });

    window.addEventListener('scroll', checkTop, { passive: true });
    checkTop();
  }

  function initCopyButtons() {
    const timers = new WeakMap();
    let lastMessage = '';

    function report(button, ok) {
      const tip = button.nextElementSibling;
      if (!tip) return;

      clearTimeout(timers.get(button));
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');

      let message = ok ? 'Copied' : 'Copy failed';
      if (message === lastMessage) message += '\u00A0';
      lastMessage = message;

      tip.textContent = '';
      void button.offsetWidth;
      button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
      window.requestAnimationFrame(() => {
        tip.textContent = message;
      });

      timers.set(
        button,
        window.setTimeout(() => {
          button.removeAttribute('data-copied');
          button.removeAttribute('data-failed');
          tip.textContent = '';
        }, 2000)
      );
    }

    async function copy(button, target) {
      const text = target.matches('input, textarea')
        ? target.value
        : target.innerText.trim();
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        report(button, true);
      } catch {
        report(button, false);
      }
    }

    if ('CommandEvent' in window) {
      document.addEventListener(
        'command',
        (event) => {
          if (event.command && event.command.startsWith('--copy')) {
            copy(event.source, event.target);
          }
        },
        true
      );
    } else {
      document.addEventListener('click', (event) => {
        const button = event.target.closest('button[command^="--copy"]');
        if (!button) return;
        const target = document.getElementById(button.getAttribute('commandfor'));
        if (target) copy(button, target);
      });
    }
  }

  function initHeaderScroll() {
    const wrapper = document.querySelector('.site-header-wrapper');
    if (!wrapper) return;

    let isScrolled = false;
    let ticking = false;

    // Hysteresis deadband: scroll down > 80px activates, scroll up < 15px deactivates
    const downThreshold = 80;
    const upThreshold = 1;

    function update() {
      const scrollY = window.scrollY;

      if (!isScrolled && scrollY > downThreshold) {
        isScrolled = true;
        wrapper.classList.add('is-scrolled');
      } else if (isScrolled && scrollY < upThreshold) {
        isScrolled = false;
        wrapper.classList.remove('is-scrolled');
      }
      ticking = false;
    }

    function onScroll() {
      if (!ticking) {
        window.requestAnimationFrame(update);
        ticking = true;
      }
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    update();
  }

  function initTypewriterEffect() {
    const lists = Array.from(document.querySelectorAll('.typewriter-list'));
    if (!lists.length) return;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    // Save initial text and clear it for typing
    lists.forEach((ul) => {
      const items = ul.querySelectorAll('.typewriter-text');
      items.forEach((el) => {
        el.dataset.fullText = el.textContent.replace(/\s+/g, ' ').trim();
        el.textContent = '';
      });
    });

    function typeItem(el, onOverlap, onComplete) {
      const fullText = el.dataset.fullText || '';
      let currentIndex = 0;
      let overlapTriggered = false;
      const baseSpeed = 32;
      const overlapRatio = 0.72; // Start next item when ~72% complete

      const cursor = document.createElement('span');
      cursor.className = 'typewriter-cursor';
      cursor.textContent = '|';
      el.appendChild(cursor);

      function typeChar() {
        if (currentIndex < fullText.length) {
          cursor.before(fullText.charAt(currentIndex));
          currentIndex++;

          if (!overlapTriggered && currentIndex >= fullText.length * overlapRatio) {
            overlapTriggered = true;
            if (typeof onOverlap === 'function') onOverlap();
          }

          const jitter = Math.random() * 24 - 12;
          setTimeout(typeChar, Math.max(16, baseSpeed + jitter));
        } else {
          setTimeout(() => {
            cursor.remove();
            if (typeof onComplete === 'function') onComplete();
          }, 350);
        }
      }

      typeChar();
    }

    function runListSequence(ul) {
      const items = Array.from(ul.querySelectorAll('.typewriter-text'));
      if (!items.length) return;

      function playNext(index) {
        if (index >= items.length) return;
        typeItem(items[index], () => {
          playNext(index + 1);
        });
      }

      playNext(0);
    }

    lists.forEach((ul) => {
      let started = false;
      const timelineParent = ul.closest('.timeline-item');

      if (timelineParent) {
        // Αν βρίσκεται μέσα σε timeline item, ξεκινά μόλις γίνει visible το συγκεκριμένο item
        const startTyping = () => {
          if (started) return;
          started = true;
          const delay = parseInt(ul.dataset.delay || '250', 10);
          setTimeout(() => {
            runListSequence(ul);
          }, delay);
        };

        if (timelineParent.classList.contains('is-visible')) {
          startTyping();
        } else {
          const mutObs = new MutationObserver(() => {
            if (timelineParent.classList.contains('is-visible')) {
              mutObs.disconnect();
              startTyping();
            }
          });
          mutObs.observe(timelineParent, { attributes: true, attributeFilter: ['class'] });
        }
        return;
      }

      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting && !started) {
              started = true;
              observer.disconnect();

              const delay = parseInt(ul.dataset.delay || '250', 10);
              setTimeout(() => {
                runListSequence(ul);
              }, delay);
            }
          });
        },
        { threshold: 0.1 }
      );

      observer.observe(ul);
    });
  }

  function initFadeUp() {
    const fadeEls = Array.from(document.querySelectorAll('.fade-up'));
    if (!fadeEls.length) return;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      fadeEls.forEach((el) => el.classList.add('is-visible'));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      {
        threshold: 0.15,
        rootMargin: '0px 0px -40px 0px', // triggers slightly before full view for smooth anticipation
      }
    );

    fadeEls.forEach((el) => observer.observe(el));
  }

  function initConnectedLines() {
    const list = document.querySelector('.connected-list');
    if (!list) return;

    const lines = Array.from(list.querySelectorAll('.line'));
    if (!lines.length) return;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      lines.forEach((l) => l.classList.add('is-visible'));
      return;
    }

    let started = false;

    function playSequence(index) {
      if (index >= lines.length) return;

      const currentLine = lines[index];
      currentLine.classList.add('is-visible');

      // When this line finishes its transition, start the next line
      function onTransitionEnd(e) {
        if (e.propertyName === 'transform') {
          currentLine.removeEventListener('transitionend', onTransitionEnd);
          playSequence(index + 1);
        }
      }

      currentLine.addEventListener('transitionend', onTransitionEnd);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && !started) {
            started = true;
            observer.disconnect();
            playSequence(0);
          }
        });
      },
      {
        threshold: 0.15,
        rootMargin: '0px 0px -40px 0px',
      }
    );

    observer.observe(list);
  }

  function initTimelineReveal() {
    const items = Array.from(document.querySelectorAll('.timeline-item'));
    if (!items.length) return;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      items.forEach((item) => item.classList.add('is-visible'));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      {
        threshold: 0.05,
        rootMargin: '0px 0px -20px 0px',
      }
    );

    items.forEach((item) => observer.observe(item));
  }

  function initExpertiseTitleSync() {
    const grid = document.querySelector('#expertise .grid');
    if (!grid) return;

    const titles = Array.from(grid.querySelectorAll('.expertise-card > summary > h3'));
    const descriptions = Array.from(grid.querySelectorAll('.expertise-card > summary > p'));
    if (!titles.length && !descriptions.length) return;

    const mq = window.matchMedia('(min-width: 640px)');
    let rafId = null;

    function syncPairHeights(elements) {
      for (let i = 0; i < elements.length; i += 2) {
        const first = elements[i];
        const second = elements[i + 1];
        if (!second) break;

        const maxHeight = Math.max(
          first.getBoundingClientRect().height,
          second.getBoundingClientRect().height
        );

        const targetHeight = `${maxHeight}px`;
        first.style.minHeight = targetHeight;
        second.style.minHeight = targetHeight;
      }
    }

    function syncHeights() {
      rafId = null;

      // Reset first to measure natural heights or clear on single-column mobile
      titles.forEach((el) => {
        el.style.minHeight = '';
      });
      descriptions.forEach((el) => {
        el.style.minHeight = '';
      });

      if (!mq.matches) return;

      syncPairHeights(titles);
      syncPairHeights(descriptions);
    }

    function scheduleSync() {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(syncHeights);
    }

    syncHeights();

    if (typeof ResizeObserver !== 'undefined') {
      const resizeObserver = new ResizeObserver(scheduleSync);
      resizeObserver.observe(grid);
    } else {
      window.addEventListener('resize', scheduleSync);
    }

    mq.addEventListener('change', scheduleSync);

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(scheduleSync);
    }
  }

  function initHeaderScrollHints() {
    const scrollers = Array.from(document.querySelectorAll('.header-scroller'));
    if (!scrollers.length) return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    scrollers.forEach((scroller) => {
      const list = scroller.querySelector('ul');
      const parent = scroller.parentElement;
      const prevBtn = (parent || scroller).querySelector('.scroll-hint--prev');
      const nextBtn = (parent || scroller).querySelector('.scroll-hint--next');
      if (!list) return;

      const items = Array.from(list.children);
      if (!items.length) return;

      function scrollByItem(direction) {
        const behavior = prefersReducedMotion ? 'auto' : 'smooth';
        const currentLeft = scroller.scrollLeft;

        if (direction > 0) {
          const leadIdx = items.findIndex(
            (li) => li.offsetLeft + li.offsetWidth > currentLeft + 20
          );
          const targetIdx = leadIdx === -1 ? 0 : Math.min(leadIdx + 1, items.length - 1);
          const targetLeft = Math.max(0, items[targetIdx].offsetLeft - 16);
          scroller.scrollTo({
            left: targetLeft > currentLeft + 4 ? targetLeft : currentLeft + items[targetIdx].offsetWidth,
            behavior,
          });
        } else {
          let prevItem = items[0];
          for (let i = items.length - 1; i >= 0; i--) {
            if (items[i].offsetLeft < currentLeft + 12) {
              prevItem = items[i];
              break;
            }
          }
          scroller.scrollTo({
            left: Math.max(0, prevItem.offsetLeft - 16),
            behavior,
          });
        }
      }

      if (prevBtn) {
        prevBtn.addEventListener('click', () => scrollByItem(-1));
      }
      if (nextBtn) {
        nextBtn.addEventListener('click', () => scrollByItem(1));
      }

      function updateScrollState() {
        if (window.innerWidth > 480) {
          scroller.classList.remove('can-scroll', 'can-scroll-start', 'can-scroll-end');
          return;
        }

        const maxScroll = scroller.scrollWidth - scroller.clientWidth;
        const hasOverflow = maxScroll > 1;

        scroller.classList.toggle('can-scroll', hasOverflow);
        scroller.classList.toggle('can-scroll-start', hasOverflow && scroller.scrollLeft > 2);
        scroller.classList.toggle('can-scroll-end', hasOverflow && scroller.scrollLeft < maxScroll - 2);
      }

      scroller.addEventListener('scroll', updateScrollState, { passive: true });
      window.addEventListener('resize', updateScrollState, { passive: true });
      window.addEventListener('scroll', updateScrollState, { passive: true });

      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(updateScrollState);
        ro.observe(scroller);
        ro.observe(list);
      }

      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(updateScrollState);
      }

      // Initial check (immediate and next tick to catch initial layout/font-scale before any user scroll)
      updateScrollState();
      window.requestAnimationFrame(updateScrollState);
      window.setTimeout(updateScrollState, 50);

      // Initial subtle nudge on mobile so users notice horizontal scrollability
      if (!prefersReducedMotion && window.innerWidth <= 480) {
        let userInteracted = false;
        const markInteracted = () => {
          userInteracted = true;
        };
        scroller.addEventListener('pointerdown', markInteracted, { once: true, passive: true });
        scroller.addEventListener('touchstart', markInteracted, { once: true, passive: true });

        window.setTimeout(() => {
          if (userInteracted || scroller.scrollLeft !== 0) return;
          if (scroller.scrollWidth <= scroller.clientWidth + 1) return;

          scroller.scrollTo({ left: 24, behavior: 'smooth' });
          window.setTimeout(() => {
            if (!userInteracted) {
              scroller.scrollTo({ left: 0, behavior: 'smooth' });
            }
          }, 340);
        }, 450);
      }
    });
  }

  function initApp() {
    initBgGraphAnimation();
    initNavScrollSpy();
    initHeaderScrollHints();
    initCopyButtons();
    initHeaderScroll();
    initTypewriterEffect();
    initFadeUp();
    initConnectedLines();
    initTimelineReveal();
    initExpertiseTitleSync();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();
