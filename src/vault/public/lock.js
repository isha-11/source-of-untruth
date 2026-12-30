// The lock's four places: three words and a number. Typing or pasting the whole phrase in one place spreads it out.
import { byId } from './dom.js';
import { wordsIn } from './phrase.js';

export function createLock({ scene, onGuess }) {
  const form = byId('lock');
  const slots = [...form.querySelectorAll('input')];

  function lightUp() {
    slots.forEach((slot, i) => {
      const isFull = slot.value.trim() !== '';
      slot.classList.toggle('full', isFull);
      scene.lightSlot(i, isFull);
    });
    form.classList.toggle('ready', slots.every((slot) => slot.value.trim() !== ''));
  }

  function fill(words, from = 0) {
    words.slice(0, slots.length - from).forEach((word, i) => { slots[from + i].value = word; });
    lightUp();
  }

  slots.forEach((slot, i) => {
    slot.addEventListener('input', () => {
      const words = wordsIn(slot.value);
      if (words.length > 1) {
        fill(words, i);
        slots[Math.min(i + words.length, slots.length) - 1].focus();
      } else lightUp();
      scene.turnDial();
    });
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    onGuess(slots.map((slot) => slot.value.trim()).filter(Boolean).join(' '));
  });

  return {
    fill(words) {
      fill(words);
      scene.turnDial(12);
      form.querySelector('button').focus({ preventScroll: true });
    },
    clear() { fill(slots.map(() => '')); },
    show(on) { form.hidden = !on; },
    refuse() {
      form.classList.remove('refused');
      form.getBoundingClientRect(); // restarts the shake
      form.classList.add('refused');
      scene.knock();
    },
  };
}
