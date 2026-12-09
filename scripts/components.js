/**
 * Alusani Academy - Shared Components
 * Handles consistent rendering of Navbar and Footer across all pages.
 */

class UIComponents {
    constructor() {
        // Determine if we are in the root folder or a subfolder to fix image/link paths
        this.isRoot = window.location.pathname.endsWith('index.html') || window.location.pathname === '/' || window.location.pathname.endsWith('/');
        this.pathPrefix = this.isRoot ? './' : '../';
    }

    init() {
        this.renderNavbar();
        this.renderFooter();
        this.initializeHamburger();
        this.initializeScrollState();
        this.highlightActiveLink();
    }

    renderNavbar() {
        const navContainer = document.querySelector('nav.navbar');
        if (!navContainer) return;

        const p = this.pathPrefix;
        const links = [
            ['programs', 'Programs'], ['about', 'About'], ['gallery', 'Gallery'],
            ['contact', 'Contact'], ['portal', 'Portal'],
        ];
        const linkHtml = links
            .map(([page, label]) => `<a href="${p}pages/${page}.html" data-page="${page}">${label}</a>`)
            .join('');

        navContainer.setAttribute('aria-label', 'Main');
        navContainer.innerHTML = `
            <div class="site-hdr">
                <a href="${p}index.html" class="site-brand" aria-label="Alusani Academy home">
                    <img src="${p}images/hero/amsa-mark.png" alt="" width="42" height="28">
                    <span class="site-desk" aria-hidden="true">ALUSANI ACADEMY</span>
                    <span class="site-mob" aria-hidden="true">AMSA</span>
                </a>
                <div class="site-links site-desk">${linkHtml}</div>
                <a class="site-enroll site-desk" href="${p}pages/applications.html">Enroll Now</a>
                <button type="button" class="site-burger" id="site-menu-button" aria-label="Open menu" aria-expanded="false" aria-controls="site-menu">
                    <svg class="site-ico-open" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
                    <svg class="site-ico-close" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
                </button>
            </div>
            <nav class="site-mnav" id="site-menu" aria-label="Main menu" hidden>
                ${linkHtml}
                <a class="site-enroll" href="${p}pages/applications.html">Enroll Now</a>
            </nav>
        `;
    }

    renderFooter() {
        const footerContainer = document.querySelector('footer');
        if (!footerContainer) return;

        const year = new Date().getFullYear();

        // Note: Using structure from application.html and index.css
        footerContainer.innerHTML = `
            <div class="container">
                <div class="footer-content">
                    <div class="footer-main">
                        <div class="footer-brand">
                            <div class="footer-logo">
                                <img src="${this.pathPrefix}images/amsaLogo.png" alt="Alusani Academy Logo" loading="lazy">
                            </div>
                            <p class="footer-description">
                                Empowering future leaders through excellence in mathematics and science education.
                            </p>
                            <div class="footer-contact">
                                <div class="contact-item">
                                    <i class="fas fa-map-marker-alt"></i>
                                    <span>346 Mahosi Street, Tshianangani, Ha-Mashamba, 0942</span>
                                </div>
                                <div class="contact-item">
                                    <i class="fas fa-envelope"></i>
                                    <span>amsaforthenation@gmail.com</span>
                                </div>
                                <div class="contact-item">
                                    <i class="fas fa-phone"></i>
                                    <span>+27 76 106 3120</span>
                                </div>
                            </div>
                        </div>

                        <div class="footer-links-grid">
                            <div class="footer-links">
                                <h4>Programs</h4>
                                <a href="${this.pathPrefix}pages/programs.html?grade=8-9">Grade 8-9 Programs</a>
                                <a href="${this.pathPrefix}pages/programs.html?grade=10-12">Grade 10-12 Programs</a>
                                <a href="#">Mathematics</a>
                                <a href="#">Science Programs</a>
                                <a href="#">Exam Preparation</a>
                            </div>
                            
                            <div class="footer-links">
                                <h4>Academy</h4>
                                <a href="${this.pathPrefix}pages/about.html">About Us</a>
                                <a href="#">Our Mission</a>
                                <a href="#">Success Stories</a>
                                <a href="#">Our Team</a>
                                <a href="#">Careers</a>
                            </div>
                            
                            <div class="footer-links">
                                <h4>Support</h4>
                                <a href="#">Contact Us</a>
                                <a href="#">FAQs</a>
                                <a href="#">Resources</a>
                                <a href="#">Privacy Policy</a>
                                <a href="#">Terms of Service</a>
                            </div>
                        </div>

                        <div class="footer-newsletter">
                            <h4>Stay Updated</h4>
                            <p>Subscribe to our newsletter for updates and educational resources</p>
                            <form class="newsletter-form">
                                <input type="email" placeholder="amsaforthenation@gmail.com" required>
                                <button type="submit">Subscribe</button>
                            </form>
                        </div>
                    </div>

                    <div class="footer-social">
                        <h4>Connect With Us</h4>
                        <div class="social-icons">
                            <a href="#" class="social-link"><i class="fab fa-facebook-f"></i></a>
                            <a href="#" class="social-link"><i class="fab fa-twitter"></i></a>
                            <a href="#" class="social-link"><i class="fab fa-instagram"></i></a>
                            <a href="#" class="social-link"><i class="fab fa-linkedin-in"></i></a>
                            <a href="#" class="social-link"><i class="fab fa-youtube"></i></a>
                        </div>
                    </div>
                </div>

                <div class="footer-bottom">
                    <div class="footer-bottom-content">
                        <p>&copy; ${year} Alusani Maths and Science Academy. All rights reserved.</p>
                        <div class="footer-credits">
                            <p>Developed and maintained by <strong>Nalokie Holdings</strong></p>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }

    // Phone menu: the button opens a full-screen menu; Escape, choosing a link or
    // widening the screen past phone size closes it.
    initializeHamburger() {
        const button = document.getElementById('site-menu-button');
        const menu = document.getElementById('site-menu');
        if (!button || !menu) return;

        const setMenu = (open) => {
            button.setAttribute('aria-expanded', open ? 'true' : 'false');
            button.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
            menu.hidden = !open;
            // Stop the page scrolling behind the full-screen menu.
            document.documentElement.style.overflow = open ? 'hidden' : '';
        };

        button.addEventListener('click', () => setMenu(menu.hidden));
        menu.querySelectorAll('a').forEach(link => link.addEventListener('click', () => setMenu(false)));
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !menu.hidden) {
                setMenu(false);
                button.focus();
            }
        });
        window.matchMedia('(min-width: 961px)').addEventListener('change', (e) => {
            if (e.matches) setMenu(false);
        });
    }

    // A shadow once the page has scrolled; on the home page the header is
    // see-through while it sits over the scroll hero.
    initializeScrollState() {
        const navbar = document.querySelector('nav.navbar');
        if (!navbar) return;
        const hero = document.getElementById('amsa-hero');

        const update = () => {
            navbar.classList.toggle('scrolled', window.scrollY > 100);
            if (hero) {
                navbar.classList.toggle('navbar--over-hero', hero.getBoundingClientRect().bottom > navbar.offsetHeight);
            }
        };
        window.addEventListener('scroll', update, { passive: true });
        window.addEventListener('resize', update);
        update();
    }

    highlightActiveLink() {
        const currentPage = window.location.pathname.split("/").pop().replace('.html', '') || 'index';
        document.querySelectorAll('nav.navbar a[data-page]').forEach(link => {
            if (link.getAttribute('data-page') === currentPage) {
                link.setAttribute('aria-current', 'page');
            } else {
                link.removeAttribute('aria-current');
            }
        });
    }
}

// Initialize on page load
document.addEventListener('DOMContentLoaded', () => {
    const ui = new UIComponents();
    ui.init();
});
