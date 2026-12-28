export class WindowVisibilityHelper {
  constructor() {
    this.isVisible = true;
    this.initializeEvent();
  }

  initializeEvent = () => {
    window.addEventListener('blur', () => {
      this.isVisible = false;
    });
    window.addEventListener('focus', () => {
      this.isVisible = true;
    });
  };

  // A click inside an iframe blurs the window although the agent is still in
  // it. The document keeps the focus then, and loses it in another window.
  isWindowVisible() {
    return !document.hidden && (this.isVisible || document.hasFocus());
  }
}

export default new WindowVisibilityHelper();
