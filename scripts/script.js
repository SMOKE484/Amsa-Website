// The site header (links, phone menu, scroll shadow) lives in components.js.
// This file used to look up #hamburger itself at load time, before
// components.js had rendered it, and the null crash stopped everything below
// from running (BUG-27).

// Programs Carousel functionality (if you have another carousel on programs page)
const programSlides = document.querySelectorAll(".carousel-slide");
const programIndicators = document.querySelectorAll(".indicator");
const programPrevBtn = document.querySelector(".prev-btn");
const programNextBtn = document.querySelector(".next-btn");
let currentProgramSlide = 0;
let programSlideInterval;

// Function to show a specific program slide
function showProgramSlide(n) {
  // Remove active class from all slides and indicators
  programSlides.forEach((slide) => slide.classList.remove("active"));
  programIndicators.forEach((indicator) =>
    indicator.classList.remove("active")
  );

  // Adjust currentProgramSlide index if out of bounds
  if (n >= programSlides.length) currentProgramSlide = 0;
  if (n < 0) currentProgramSlide = programSlides.length - 1;

  // Add active class to current slide and indicator
  programSlides[currentProgramSlide].classList.add("active");
  programIndicators[currentProgramSlide].classList.add("active");
}

// Function to move to next program slide
function nextProgramSlide() {
  currentProgramSlide++;
  showProgramSlide(currentProgramSlide);
}

// Function to move to previous program slide
function prevProgramSlide() {
  currentProgramSlide--;
  showProgramSlide(currentProgramSlide);
}

// Add event listeners to program carousel controls if they exist
if (programPrevBtn && programNextBtn) {
  programPrevBtn.addEventListener("click", () => {
    clearInterval(programSlideInterval);
    prevProgramSlide();
    startProgramSlideShow();
  });

  programNextBtn.addEventListener("click", () => {
    clearInterval(programSlideInterval);
    nextProgramSlide();
    startProgramSlideShow();
  });
}

// Add event listeners to program indicators if they exist
if (programIndicators.length > 0) {
  programIndicators.forEach((indicator) => {
    indicator.addEventListener("click", () => {
      clearInterval(programSlideInterval);
      currentProgramSlide = parseInt(indicator.getAttribute("data-slide"));
      showProgramSlide(currentProgramSlide);
      startProgramSlideShow();
    });
  });
}

// Start automatic program slideshow
function startProgramSlideShow() {
  programSlideInterval = setInterval(nextProgramSlide, 5000);
}

// Initialize program carousel if elements exist
if (programSlides.length > 0) {
  showProgramSlide(currentProgramSlide);
  startProgramSlideShow();
}

// Smooth scrolling for anchor links
document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
  anchor.addEventListener("click", function (e) {
    e.preventDefault();
    const targetId = this.getAttribute("href");
    if (targetId === "#") return;

    const targetElement = document.querySelector(targetId);
    if (targetElement) {
      window.scrollTo({
        top: targetElement.offsetTop - 80,
        behavior: "smooth",
      });
    }
  });
});

// Animation on scroll
const animateOnScroll = () => {
  const elements = document.querySelectorAll(
    ".program-card, .testimonial-card"
  );

  elements.forEach((element) => {
    const elementPosition = element.getBoundingClientRect().top;
    const screenPosition = window.innerHeight / 1.3;

    if (elementPosition < screenPosition) {
      element.style.opacity = 1;
      element.style.transform = "translateY(0)";
    }
  });
};

// Initialize elements for animation
document
  .querySelectorAll(".program-card, .testimonial-card")
  .forEach((element) => {
    element.style.opacity = 0;
    element.style.transform = "translateY(50px)";
    element.style.transition = "all 0.8s ease";
  });

window.addEventListener("scroll", animateOnScroll);
// Trigger once on load in case elements are already in view
window.addEventListener("load", animateOnScroll);
