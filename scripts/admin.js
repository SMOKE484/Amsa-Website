// Admin Dashboard JavaScript
document.addEventListener('DOMContentLoaded', () => {
    // Constants
    const STATUS = {
        SUBMITTED: 'submitted',
        UNDER_REVIEW: 'under-review',
        APPROVED: 'approved',
        REJECTED: 'rejected'
    };

    const PAYMENT_STATUS = {
        PENDING: 'pending',
        APPLICATION_PAID: 'application_paid',
        FULLY_PAID: 'fully_paid'
    };

    // Prices come from applicationScripts/feeRules.js (loaded by admin.html as
    // window.amsaFeeRules), the same table the student portal uses.
    const feeRules = window.amsaFeeRules;
    // Re-enrolment helpers and the previous-year panel (admin.html loads them).
    const enrolmentRules = window.amsaEnrolmentRules;
    const historyPanel = window.amsaHistoryPanel;
    // Overdue badge / filter for the Payments tab (applicationScripts/adminOverdue.js).
    const overdue = window.amsaOverdue;
    // First line of the Status History (applicationScripts/statusHistory.js).
    const statusHistoryRules = window.amsaStatusHistory;
    // Earlier years' applications: Archive page, view-only (adminArchive.js).
    const archive = window.amsaArchive;
    if (!feeRules) console.error('[admin] feeRules.js did not load; fee amounts will show as R0.00');

    // Subject lists for each grade
    const SUBJECTS_BY_GRADE = {
        "8": ["Mathematics", "Natural Sciences", "English", "Social Sciences", "Technology", "Economic Management Sciences", "Life Orientation", "Creative Arts"],
        "9": ["Mathematics", "Natural Sciences", "English", "Social Sciences", "Technology", "Economic Management Sciences", "Life Orientation", "Creative Arts"],
        "10": ["Mathematics", "Physical Sciences", "Life Sciences", "English", "Accounting", "Business Studies", "Geography", "History", "Life Orientation"],
        "11": ["Mathematics", "Physical Sciences", "Life Sciences", "English", "Accounting", "Business Studies", "Geography", "History", "Life Orientation"],
        "12": ["Mathematics", "Physical Sciences", "Life Sciences", "English", "Accounting", "Business Studies", "Geography", "History", "Life Orientation"]
    };

    const APPLICATIONS_PER_PAGE = 10;
    const CACHE_TTL = 3600000; // 1 hour in ms

    function sanitizeHtml(str) {
        if (str == null) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // DOM Elements
    const loginSection = document.getElementById('loginSection');
    const dashboardSection = document.getElementById('dashboardSection');
    const googleSignInBtn = document.getElementById('googleSignInBtn');
    const logoutBtn = document.getElementById('logoutBtn');
    const adminAvatar = document.getElementById('adminAvatar');
    const adminName = document.getElementById('adminName');
    const menuItems = document.querySelectorAll('.menu-item');
    const contentSections = document.querySelectorAll('.content-section');
    const backToListBtn = document.getElementById('backToListBtn');
    const applicationsTableBody = document.getElementById('applicationsTableBody');
    const paymentsTableBody = document.getElementById('paymentsTableBody');
    const statusFilter = document.getElementById('statusFilter');
    const gradeFilter = document.getElementById('gradeFilter');
    const paymentFilter = document.getElementById('paymentFilter');
    const paymentStatusFilter = document.getElementById('paymentStatusFilter');
    const paymentPlanFilter = document.getElementById('paymentPlanFilter');
    const searchInput = document.getElementById('searchInput');
    const paymentSearchInput = document.getElementById('paymentSearchInput');
    const saveStatusBtn = document.getElementById('saveStatusBtn');
    const statusChangeSelect = document.getElementById('statusChangeSelect');
    const downloadApplicationBtn = document.getElementById('downloadApplicationBtn');
    const prevPageBtn = document.getElementById('prevPageBtn');
    const nextPageBtn = document.getElementById('nextPageBtn');
    const pageInfo = document.getElementById('pageInfo');
    const editApplicationBtn = document.getElementById('editApplicationBtn');
    
    // Modal Elements
    const paymentDetailModal = document.getElementById('paymentDetailModal');
    const closePaymentModal = document.getElementById('closePaymentModal');
    const modalCloseBtn = paymentDetailModal?.querySelector('.close');
    
    // Edit Modal Elements
    const editApplicationModal = document.getElementById('editApplicationModal');
    const closeEditModal = document.getElementById('closeEditModal');
    const cancelEditBtn = document.getElementById('cancelEditBtn');
    const saveEditBtn = document.getElementById('saveEditBtn');
    
    // Edit Form Elements
    const editFirstName = document.getElementById('editFirstName');
    const editLastName = document.getElementById('editLastName');
    const editEmail = document.getElementById('editEmail');
    const editPhone = document.getElementById('editPhone');
    const editGrade = document.getElementById('editGrade');
    const editSchool = document.getElementById('editSchool');
    const editPaymentPlan = document.getElementById('editPaymentPlan');
    const editPaymentStatus = document.getElementById('editPaymentStatus');
    const editParentName = document.getElementById('editParentName');
    const editParentPhone = document.getElementById('editParentPhone');
    const editSubjectsContainer = document.getElementById('editSubjectsContainer');
    
    // State
    // allApplications = every applications/{uid} doc (what the cache holds);
    // applications = the current enrolment year only (every view except the
    // Archive); archivedApplications = earlier years. Nothing is deleted.
    let allApplications = [];
    let applications = [];
    let archivedApplications = [];
    let applicationsLoaded = false;
    let detailOpenedFrom = 'applications';
    let currentApplication = null;
    
    // Pagination
    let currentPage = 1;
    let filteredApplications = [];
    
    // Sorting
    let sortColumn = null;
    let sortDirection = 'asc';

    // Listener for the specific application detail view
    let currentApplicationListener = null;

    // Check if Firebase is properly initialized
    function checkFirebaseAvailability() {
        if (!window.firebase) {
            console.error("Firebase is not properly initialized");
            return false;
        }
        
        const requiredFunctions = [
            'auth', 'db', 'signInWithPopup', 'GoogleAuthProvider', 'signOut', 
            'onAuthStateChanged', 'collection', 'getDocs', 'getDoc', 'doc', 
            'updateDoc', 'query', 'where', 'orderBy', 'serverTimestamp', 'arrayUnion',
            'onSnapshot'
        ];
        
        const missingFunctions = requiredFunctions.filter(func => !window.firebase[func]);
        if (missingFunctions.length > 0) {
            console.error("Missing Firebase functions:", missingFunctions);
            return false;
        }
        
        return true;
    }

    // Event Listeners
    googleSignInBtn.addEventListener('click', handleGoogleSignIn);
    logoutBtn.addEventListener('click', handleLogout);
    
    menuItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const section = item.getAttribute('data-section');
            if (section !== 'applicationDetail') {
                cleanupDetailListener();
            }
            showSection(section);
        });
    });
    
    backToListBtn.addEventListener('click', () => {
        cleanupDetailListener();
        showSection(detailOpenedFrom);
    });

    const archiveTableBody = document.getElementById('archiveTableBody');
    const archiveCount = document.getElementById('archiveCount');
    const archiveSearchInput = document.getElementById('archiveSearchInput');
    let archiveSearchTimeout;
    if (archiveSearchInput) {
        archiveSearchInput.addEventListener('input', () => {
            clearTimeout(archiveSearchTimeout);
            archiveSearchTimeout = setTimeout(renderArchive, 300);
        });
    }
    
    statusFilter.addEventListener('change', filterApplications);
    gradeFilter.addEventListener('change', filterApplications);
    paymentFilter.addEventListener('change', filterApplications);
    paymentStatusFilter.addEventListener('change', renderPayments);
    paymentPlanFilter.addEventListener('change', renderPayments);
    searchInput.addEventListener('input', () => {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(filterApplications, 300);
    });
    paymentSearchInput.addEventListener('input', () => {
        clearTimeout(paymentSearchTimeout);
        paymentSearchTimeout = setTimeout(renderPayments, 300);
    });
    saveStatusBtn.addEventListener('click', updateApplicationStatus);
    const deregisterBtn = document.getElementById('deregisterBtn');
    if (deregisterBtn) deregisterBtn.addEventListener('click', deregisterCurrentLearner);
    downloadApplicationBtn.addEventListener('click', downloadApplicationPDF);
    prevPageBtn.addEventListener('click', goToPrevPage);
    nextPageBtn.addEventListener('click', goToNextPage);
    
    // Edit Application Listeners
    editApplicationBtn.addEventListener('click', openEditModal);
    closeEditModal.addEventListener('click', () => editApplicationModal.style.display = 'none');
    cancelEditBtn.addEventListener('click', () => editApplicationModal.style.display = 'none');
    saveEditBtn.addEventListener('click', saveEditedApplication);
    
    // Modal event listeners
    if (closePaymentModal) {
        closePaymentModal.addEventListener('click', () => {
            paymentDetailModal.style.display = 'none';
        });
    }
    
    if (modalCloseBtn) {
        modalCloseBtn.addEventListener('click', () => {
            paymentDetailModal.style.display = 'none';
        });
    }
    
    if (paymentDetailModal) {
        paymentDetailModal.addEventListener('click', (e) => {
            if (e.target === paymentDetailModal) {
                paymentDetailModal.style.display = 'none';
            }
        });
    }
    
    if (editApplicationModal) {
        editApplicationModal.addEventListener('click', (e) => {
            if (e.target === editApplicationModal) {
                editApplicationModal.style.display = 'none';
            }
        });
    }
    
    // Debounce for search
    let searchTimeout;
    let paymentSearchTimeout;

    // Event delegation for collapsible sections and payment actions
    const mainContent = document.querySelector('.main-content');
    if (mainContent) {
        mainContent.addEventListener('click', (e) => {
            const header = e.target.closest('.collapsible-header');
            
            if (header) {
                e.preventDefault();
                
                const targetId = header.dataset.target;
                if (!targetId) {
                    console.warn('Collapsible header missing data-target attribute');
                    return;
                }
                
                const content = document.getElementById(targetId);
                if (!content) {
                    console.error(`Collapsible content with ID ${targetId} not found`);
                    return;
                }
                
                header.classList.toggle('collapsed');
            }
            
            // Handle mark as paid button clicks
            const markPaidBtn = e.target.closest('.mark-as-paid-btn');
            if (markPaidBtn) {
                e.preventDefault();
                e.stopPropagation();
                const month = markPaidBtn.getAttribute('data-month');
                const amount = markPaidBtn.getAttribute('data-amount');
                markPaymentAsPaid(month, amount);
            }
            
            // Handle view payment details button clicks
            const viewPaymentBtn = e.target.closest('.view-payment-btn');
            if (viewPaymentBtn) {
                e.preventDefault();
                e.stopPropagation();
                const month = viewPaymentBtn.getAttribute('data-month');
                const amount = viewPaymentBtn.getAttribute('data-amount');
                const date = viewPaymentBtn.getAttribute('data-date');
                const reference = viewPaymentBtn.getAttribute('data-reference');
                const method = viewPaymentBtn.getAttribute('data-method');
                
                showPaymentDetails('monthly', amount, month, date, reference, method);
            }
        });
    }

    // Initialize
    checkAuthState();
    
    // Helper function to clean up the detail view listener
    function cleanupDetailListener() {
        console.log('Cleaning up detail view listener');
        
        // Unsubscribe from Firebase listener
        if (currentApplicationListener && typeof currentApplicationListener === 'function') {
            currentApplicationListener();
            currentApplicationListener = null;
        }
        
        // Clear current application data
        currentApplication = null;
        
        // Remove any loading overlay
        const detailSection = document.getElementById('applicationDetailSection');
        if (detailSection) {
            const loadingOverlay = detailSection.querySelector('.detail-loading-overlay');
            if (loadingOverlay) {
                loadingOverlay.remove();
            }
        }
    }

    // IMPROVED Helper function to extract payments from Firestore data
    function extractPayments(firestoreData) {
        const payments = {};
        
        // Check ALL fields in the data for payment information
        Object.keys(firestoreData).forEach(key => {
            // Look for payments in nested structure (payments.october_2025, etc.)
            if (key.startsWith('payments.')) {
                const monthKey = key.replace('payments.', '');
                payments[monthKey] = firestoreData[key];
            }
            // Also check for direct payment fields
            else if (key.includes('_payment') || key.includes('Payment')) {
                payments[key] = firestoreData[key];
            }
        });
        
        // Also check if there's a direct payments object
        if (firestoreData.payments && typeof firestoreData.payments === 'object') {
            Object.assign(payments, firestoreData.payments);
        }
        
        // Check for payment fields directly on the data object
        const paymentFields = ['payment', 'paid', 'amount', 'reference', 'paidAt'];
        paymentFields.forEach(field => {
            if (firestoreData[field] && field !== 'paymentStatus' && field !== 'paymentPlan') {
                payments[field] = firestoreData[field];
            }
        });
        
        console.log("Extracted payments from data:", payments, "from data:", firestoreData);
        return Object.keys(payments).length > 0 ? payments : undefined;
    }

    // Helper function to safely convert Firestore timestamp to Date
    function safeConvertToDate(timestamp) {
        if (!timestamp) return new Date();
        
        try {
            // Check if it's a Firestore Timestamp
            if (timestamp.toDate && typeof timestamp.toDate === 'function') {
                return timestamp.toDate();
            }
            // Check if it's already a Date
            if (timestamp instanceof Date) {
                return timestamp;
            }
            // Try to parse as string
            if (typeof timestamp === 'string') {
                const date = new Date(timestamp);
                if (!isNaN(date.getTime())) {
                    return date;
                }
            }
            // Fallback to current date
            return new Date();
        } catch (error) {
            console.warn('Error converting timestamp to Date:', error);
            return new Date();
        }
    }

    // Functions
    async function checkAuthState() {
        if (!checkFirebaseAvailability()) {
            console.error("Firebase is not properly initialized");
            showToast("Admin portal is not properly configured. Please contact support.", "error");
            return;
        }

        const { onAuthStateChanged, doc, getDoc } = window.firebase;

        onAuthStateChanged(window.firebase.auth, async (user) => {
            if (user) {
                try {
                    showDashboardLoading(true);
                    
                    // Check if user is admin
                    const adminDoc = await getDoc(doc(window.firebase.db, "admins", user.uid));
                    if (adminDoc.exists() && adminDoc.data().role === "admin") {
                        loginSection.style.display = 'none';
                        dashboardSection.style.display = 'block';
                        adminAvatar.textContent = user.displayName ? user.displayName[0].toUpperCase() : user.email[0].toUpperCase();
                        adminName.textContent = user.displayName || user.email;
                        
                        // Load applications immediately
                        await loadInitialApplications();
                        
                        // Show dashboard immediately
                        showDashboardLoading(false);
                        
                        // Setup real-time listeners
                        setupRealTimeListeners();
                        setupTripListeners();
                        
                    } else {
                        alert("You don't have permission to access the admin portal.");
                        handleLogout();
                    }
                } catch (error) {
                    console.error("Error checking admin status:", error);
                    if (error.code === 'permission-denied') {
                        alert("Permission denied. Please check Firebase security rules.");
                    } else {
                        alert("Authentication error: " + error.message);
                    }
                    handleLogout();
                }
            } else {
                loginSection.style.display = 'flex';
                dashboardSection.style.display = 'none';
                showDashboardLoading(false);
            }
        });
    }
    
    function handleGoogleSignIn() {
        if (!checkFirebaseAvailability()) return;

        const { signInWithPopup, GoogleAuthProvider } = window.firebase;
        const provider = new GoogleAuthProvider();
        
        provider.addScope('email');
        provider.addScope('profile');
        
        signInWithPopup(window.firebase.auth, provider)
            .catch(error => {
                console.error("Google Sign-In Error:", error);
                if (error.code === 'auth/cancelled-popup-request') {
                    console.log("Sign-in popup was cancelled");
                } else {
                    alert("Sign in failed: " + error.message);
                }
            });
    }
    
    function handleLogout() {
        if (confirm("Are you sure you want to log out?")) {
            // Clean up listeners
            if (window.applicationsListener) {
                window.applicationsListener();
                window.applicationsListener = null;
            }
            if (window.tripsListener) {
                window.tripsListener();
                window.tripsListener = null;
            }
            if (window.tripSubmissionsListener) {
                window.tripSubmissionsListener();
                window.tripSubmissionsListener = null;
            }

            cleanupDetailListener();

            // Clear heavy data
            allApplications = [];
            applications = [];
            archivedApplications = [];
            applicationsLoaded = false;
            filteredApplications = [];
            trips = [];
            tripSubmissions = [];
            
            if (!checkFirebaseAvailability()) return;
            const { signOut } = window.firebase;
            signOut(window.firebase.auth);
        }
    }
    
    function showSection(sectionId) {
        console.log(`Attempting to show section: ${sectionId}`);
        
        if (sectionId !== 'applicationDetail') {
            cleanupDetailListener();
        }

        menuItems.forEach(item => {
            item.classList.toggle('active', item.getAttribute('data-section') === sectionId);
        });
        
        let targetSection = null;
        contentSections.forEach(section => {
            if (section.id === `${sectionId}Section`) {
                section.classList.add('active');
                targetSection = section;
            } else {
                section.classList.remove('active');
            }
        });

        if (!targetSection) {
            console.error(`Section with ID ${sectionId}Section not found`);
            alert('Error: Could not display the requested section. Please contact support.');
            return;
        }

        if (sectionId === 'applications') {
            renderApplications();
            updatePagination();
        } else if (sectionId === 'payments') {
            renderPayments();
        } else if (sectionId === 'analytics') {
            initializeAnalyticsCharts();
        } else if (sectionId === 'archive') {
            renderArchive();
        } else if (sectionId === 'trips') {
            // Was previously missing entirely (unlike applications/payments/analytics
            // above) -- re-render defensively on every visit to this section instead
            // of relying solely on the onSnapshot listener having already populated
            // the tables beforehand.
            renderTrips();
            renderTripSubmissions();
        }
    }

    function initializeAnalyticsCharts() {
        if (!window.Chart || !applications.length) return;

        const gradeCounts = {};
        const statusCounts = {};
        const paymentCounts = {};
        const monthlyRevenue = {};

        applications.forEach(app => {
            const grade = `Grade ${app.grade || '?'}`;
            gradeCounts[grade] = (gradeCounts[grade] || 0) + 1;

            const status = app.status || 'unknown';
            statusCounts[status] = (statusCounts[status] || 0) + 1;

            const payStatus = app.paymentStatus || 'unknown';
            paymentCounts[payStatus] = (paymentCounts[payStatus] || 0) + 1;

            if (app.payments) {
                Object.values(app.payments).forEach(p => {
                    if (p.paid && p.paidAt) {
                        const key = new Date(p.paidAt).toLocaleString('default', { month: 'short', year: 'numeric' });
                        monthlyRevenue[key] = (monthlyRevenue[key] || 0) + (p.amount || 0);
                    }
                });
            }
        });

        ['gradeChart', 'statusChart', 'paymentChart', 'revenueChart'].forEach(id => {
            const existing = Chart.getChart(id);
            if (existing) existing.destroy();
        });

        new Chart(document.getElementById('gradeChart'), {
            type: 'bar',
            data: { labels: Object.keys(gradeCounts), datasets: [{ label: 'Applications', data: Object.values(gradeCounts), backgroundColor: '#4e73df' }] },
            options: { responsive: true, plugins: { legend: { display: false } } }
        });

        new Chart(document.getElementById('statusChart'), {
            type: 'pie',
            data: { labels: Object.keys(statusCounts), datasets: [{ data: Object.values(statusCounts) }] },
            options: { responsive: true }
        });

        new Chart(document.getElementById('paymentChart'), {
            type: 'doughnut',
            data: { labels: Object.keys(paymentCounts), datasets: [{ data: Object.values(paymentCounts) }] },
            options: { responsive: true }
        });

        new Chart(document.getElementById('revenueChart'), {
            type: 'line',
            data: { labels: Object.keys(monthlyRevenue), datasets: [{ label: 'Revenue (R)', data: Object.values(monthlyRevenue), borderColor: '#1cc88a', fill: false }] },
            options: { responsive: true }
        });
    }
    
    // Setup real-time listeners if available
    function setupRealTimeListeners() {
        if (typeof window.firebase.onSnapshot === 'function') {
            try {
                setupApplicationsListener();
                console.log("Real-time listeners initialized");
            } catch (error) {
                console.warn("Real-time listeners not available:", error);
                showToast("Real-time updates not available. Manual refresh required.", "warning");
            }
        } else {
            console.warn("onSnapshot not available. Using manual refresh only.");
            showToast("Real-time updates not available. Manual refresh required.", "warning");
        }
    }
    
    // Real-time applications listener (for the main list)
    function setupApplicationsListener() {
        if (!checkFirebaseAvailability() || !window.firebase.onSnapshot) return;

        const { collection, query, orderBy, onSnapshot } = window.firebase;
        
        try {
            // Only setup listeners if we don't already have them
            if (!window.applicationsListener) {
                const q = query(collection(window.firebase.db, "applications"), orderBy("submittedAt", "desc"));
                
                window.applicationsListener = onSnapshot(q, (querySnapshot) => {
                    console.log('Real-time update received');
                    
                    allApplications = querySnapshot.docs.map(doc => {
                        const data = doc.data();
                        const app = {
                            id: doc.id,
                            ...data,
                            submittedAt: safeConvertToDate(data.submittedAt)
                        };
                        
                        app.payments = extractPayments(data);
                        const subjectCount = app.selectedSubjects ? app.selectedSubjects.length : 0;
                        const paymentPlan = app.paymentPlan || 'upfront';
                        const totalAmount = calculateTotalAmount(subjectCount, paymentPlan, app);
                        app.calculatedAmountPaid = calculateAmountPaid(app, totalAmount);
                        
                        return app;
                    });
                    
                    // Update cache
                    localStorage.setItem('cachedApplications', JSON.stringify({
                        data: allApplications.map(app => ({
                            ...app,
                            submittedAt: app.submittedAt.toISOString(),
                            calculatedAmountPaid: app.calculatedAmountPaid,
                            payments: app.payments
                        })),
                        timestamp: Date.now()
                    }));
                    
                    // Current year -> applications/filteredApplications, older -> Archive
                    applyYearSplit();
                    
                    updateStats();
                    renderApplications();
                    renderPayments();
                    updatePagination();
                    
                }, (error) => {
                    console.error("Real-time listener error:", error);
                });
                
                console.log("Real-time listeners initialized");
            }
        } catch (error) {
            console.error("Error setting up applications listener:", error);
            throw error;
        }
    }

    // Load applications for initial display
    async function loadInitialApplications() {
        try {
            // First try to load from cache for instant display
            const cached = localStorage.getItem('cachedApplications');
            if (cached) {
                try {
                    const parsedCache = JSON.parse(cached);
                    if (Date.now() - parsedCache.timestamp < CACHE_TTL) {
                        allApplications = parsedCache.data.map(app => ({
                            ...app,
                            submittedAt: new Date(app.submittedAt),
                            statusUpdates: app.statusUpdates ? app.statusUpdates.map(update => ({
                                ...update,
                                timestamp: new Date(update.timestamp)
                            })) : [],
                            calculatedAmountPaid: app.calculatedAmountPaid || 0,
                            payments: app.payments || {}
                        }));
                        
                        applyYearSplit();
                        
                        updateStats();
                        renderApplications();
                        updatePagination();
                        showToast('Loaded from cache', 'info');
                        return; // Exit early if cache is valid
                    }
                } catch (error) {
                    console.error("Error loading from cache:", error);
                }
            }
            
            // Load all applications from Firebase
            const { collection, getDocs, query, orderBy } = window.firebase;
            
            const q = query(
                collection(window.firebase.db, "applications"), 
                orderBy("submittedAt", "desc")
            );
            
            const querySnapshot = await getDocs(q);
            
            allApplications = querySnapshot.docs.map(doc => {
                const data = doc.data();
                const app = {
                    id: doc.id,
                    ...data,
                    submittedAt: safeConvertToDate(data.submittedAt),
                    statusUpdates: data.statusUpdates ? data.statusUpdates.map(update => ({
                        ...update,
                        timestamp: safeConvertToDate(update.timestamp)
                    })) : []
                };
                
                // Process payments and calculate amount paid
                app.payments = extractPayments(data);
                const subjectCount = app.selectedSubjects ? app.selectedSubjects.length : 0;
                const paymentPlan = app.paymentPlan || 'upfront';
                const totalAmount = calculateTotalAmount(subjectCount, paymentPlan, app);
                app.calculatedAmountPaid = calculateAmountPaid(app, totalAmount);
                
                return app;
            });
            
            applyYearSplit();
            
            // Cache the data
            localStorage.setItem('cachedApplications', JSON.stringify({
                data: allApplications.map(app => ({
                    ...app,
                    submittedAt: app.submittedAt.toISOString(),
                    statusUpdates: app.statusUpdates ? app.statusUpdates.map(update => ({
                        ...update,
                        timestamp: update.timestamp.toISOString()
                    })) : [],
                    calculatedAmountPaid: app.calculatedAmountPaid,
                    payments: app.payments
                })),
                timestamp: Date.now()
            }));
            
            updateStats();
            renderApplications();
            updatePagination();
            
            showToast('Applications loaded successfully', 'success');
            
        } catch (error) {
            console.error("Error loading applications:", error);
            showToast("Using cached data", "warning");
            loadFromCache();
        }
    }
    
    // Load from cache as fallback
    function loadFromCache() {
        const cached = localStorage.getItem('cachedApplications');
        if (cached) {
            try {
                const parsedCache = JSON.parse(cached);
                if (Date.now() - parsedCache.timestamp < CACHE_TTL) {
                    console.log('Loading applications from cache');
                    allApplications = parsedCache.data.map(app => ({
                        ...app,
                        submittedAt: new Date(app.submittedAt),
                        statusUpdates: app.statusUpdates ? app.statusUpdates.map(update => ({
                            ...update,
                            timestamp: new Date(update.timestamp)
                        })) : [],
                        calculatedAmountPaid: app.calculatedAmountPaid || 0,
                        payments: app.payments || {}
                    }));
                    
                    applyYearSplit();
                    
                    console.log('Loaded from cache. Total apps:', applications.length);
                    
                    updateStats();
                    renderApplications();
                    updatePagination();
                    showToast('Loaded from cache', 'warning');
                    return;
                }
            } catch (error) {
                console.error("Error loading from cache:", error);
            }
        }
        
        // No data available
        console.log('No cached data available');
        allApplications = [];
        applyYearSplit();
        updateStats();
        renderApplications();
        updatePagination();
        showToast('No application data available', 'error');
    }
    
    // Splits allApplications into the current year (applications) and the
    // Archive. Call after every load of allApplications.
    function applyYearSplit() {
        const split = archive ? archive.splitByYear(allApplications) : { current: allApplications, archived: [] };
        applications = split.current;
        archivedApplications = split.archived;
        filteredApplications = [...applications];
        applicationsLoaded = true;
        renderArchive();
    }

    function renderArchive() {
        if (!archive || !archiveTableBody || !applicationsLoaded) return;
        archive.renderArchiveTable(archiveTableBody, archiveCount, archivedApplications, {
            search: archiveSearchInput ? archiveSearchInput.value : '',
            onView: (id) => viewApplication(id, 'archive')
        });
    }

    // Archived records are view-only; the buttons are hidden, this is the backstop.
    function refuseIfArchived() {
        if (archive && currentApplication && archive.isArchivedApplication(currentApplication)) {
            showToast('This is an archived application from an earlier year. It is view-only and cannot be changed.', 'warning');
            return true;
        }
        return false;
    }

    function updateStats() {
        const totalApps = applications.length;
        const pendingApps = applications.filter(app => 
            app.status === STATUS.SUBMITTED || !app.status).length;
        const approvedApps = applications.filter(app => 
            app.status === STATUS.APPROVED).length;
        const paidApps = applications.filter(app => 
            app.paymentStatus === PAYMENT_STATUS.FULLY_PAID).length;
        
        console.log('Stats update - Total:', totalApps, 'Pending:', pendingApps, 'Approved:', approvedApps, 'Paid:', paidApps);
        
        document.getElementById('totalApplications').textContent = totalApps || '0';
        document.getElementById('pendingApplications').textContent = pendingApps || '0';
        document.getElementById('approvedApplications').textContent = approvedApps || '0';
        document.getElementById('paidApplications').textContent = paidApps || '0';
        
        const recentApps = applications.slice(0, 5);
        const recentList = document.getElementById('recentApplicationsList');
        recentList.innerHTML = '';
        
        if (recentApps.length === 0) {
            const p = document.createElement('p');
            p.className = 'no-data';
            p.textContent = 'No applications found';
            recentList.appendChild(p);
            return;
        }
        
        recentApps.forEach(app => {
            const appElement = document.createElement('div');
            appElement.className = 'application-item';
            
            const appInfo = document.createElement('div');
            appInfo.className = 'app-info';
            const h4 = document.createElement('h4');
            h4.textContent = `${app.firstName} ${app.lastName}`;
            const p = document.createElement('p');
            p.textContent = `Grade ${app.grade} - ${app.school}`;
            appInfo.appendChild(h4);
            appInfo.appendChild(p);
            
            const appStatus = document.createElement('div');
            appStatus.className = 'app-status';
            const span = document.createElement('span');
            span.className = `status-badge status-${app.status || STATUS.SUBMITTED}`;
            span.textContent = app.status || STATUS.SUBMITTED;
            appStatus.appendChild(span);
            
            appElement.appendChild(appInfo);
            appElement.appendChild(appStatus);
            recentList.appendChild(appElement);
        });
    }
    
    function renderApplications() {
        console.log('renderApplications called. Total filtered apps:', filteredApplications.length, 'Total apps:', applications.length);
        
        const startIndex = (currentPage - 1) * APPLICATIONS_PER_PAGE;
        const endIndex = Math.min(startIndex + APPLICATIONS_PER_PAGE, filteredApplications.length);
        const pageApplications = filteredApplications.slice(startIndex, endIndex);
        
        applicationsTableBody.innerHTML = '';
        
        // Check if we have any data at all
        if (applications.length === 0 && filteredApplications.length === 0) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 8;
            td.className = 'no-data';
            td.textContent = applicationsLoaded
                ? (archive ? archive.currentEmptyMessage(archivedApplications.length) : 'No applications found.')
                : 'Loading applications...';
            tr.appendChild(td);
            applicationsTableBody.appendChild(tr);
            return;
        }
        
        if (pageApplications.length === 0) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 8;
            td.className = 'no-data';
            td.textContent = 'No applications match your filters. Try resetting the filters or clear the search.';
            tr.appendChild(td);
            applicationsTableBody.appendChild(tr);
            return;
        }
        
        pageApplications.forEach(app => {
            const row = document.createElement('tr');
            
            const tdName = document.createElement('td');
            tdName.textContent = `${app.firstName || ''} ${app.lastName || ''}`;
            if (enrolmentRules && enrolmentRules.isReturningLearner(app)) {
                const badge = document.createElement('span');
                badge.className = 'status-badge status-approved';
                badge.textContent = 'Returning learner';
                badge.style.marginLeft = '6px';
                tdName.appendChild(badge);
            }
            row.appendChild(tdName);
            
            const tdGrade = document.createElement('td');
            tdGrade.textContent = `Grade ${app.grade || ''}`;
            row.appendChild(tdGrade);
            
            const tdSchool = document.createElement('td');
            tdSchool.textContent = app.school || 'N/A';
            row.appendChild(tdSchool);
            
            const tdSubjects = document.createElement('td');
            if (app.selectedSubjects && Array.isArray(app.selectedSubjects)) {
                tdSubjects.textContent = app.selectedSubjects.slice(0, 2).join(', ') + (app.selectedSubjects.length > 2 ? '...' : '');
            } else {
                tdSubjects.textContent = 'N/A';
            }
            row.appendChild(tdSubjects);
            
            const tdStatus = document.createElement('td');
            const spanStatus = document.createElement('span');
            spanStatus.className = `status-badge status-${app.status || STATUS.SUBMITTED}`;
            spanStatus.textContent = app.status || STATUS.SUBMITTED;
            tdStatus.appendChild(spanStatus);
            row.appendChild(tdStatus);
            
            const tdPaymentStatus = document.createElement('td');
            const spanPaymentStatus = document.createElement('span');
            spanPaymentStatus.className = `status-badge payment-status-${app.paymentStatus || PAYMENT_STATUS.PENDING}`;
            spanPaymentStatus.textContent = app.paymentStatus || PAYMENT_STATUS.PENDING;
            tdPaymentStatus.appendChild(spanPaymentStatus);
            row.appendChild(tdPaymentStatus);
            
            const tdSubmitted = document.createElement('td');
            tdSubmitted.textContent = formatDate(app.submittedAt);
            row.appendChild(tdSubmitted);
            
            const tdActions = document.createElement('td');
            const button = document.createElement('button');
            button.className = 'btn btn-outline view-app-btn';
            button.dataset.id = app.id;
            const i = document.createElement('i');
            i.className = 'fas fa-eye';
            button.appendChild(i);
            button.appendChild(document.createTextNode(' View'));
            tdActions.appendChild(button);
            row.appendChild(tdActions);
            
            applicationsTableBody.appendChild(row);
        });
        
        document.querySelectorAll('.view-app-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const appId = btn.getAttribute('data-id');
                console.log(`View button clicked for application ID: ${appId}`);
                viewApplication(appId);
            });
        });
    }

    function viewApplication(appId, from = 'applications') {
        detailOpenedFrom = from === 'archive' ? 'archive' : 'applications';
        console.log(`Setting up real-time listener for application ID: ${appId}`);
        
        // Clean up any existing listener
        cleanupDetailListener();
        
        // Set a loading state
        showApplicationDetailLoading(true);
        
        // First load the application data immediately
        const app = allApplications.find(app => app.id === appId);
        if (app) {
            // Use cached data for immediate display
            currentApplication = processApplicationData(app.id, app);
            renderApplicationDetails();
            showSection('applicationDetail');
            showApplicationDetailLoading(false);
        }
        
        // Then set up the real-time listener in the background
        const { doc, onSnapshot } = window.firebase;
        const appRef = doc(window.firebase.db, "applications", appId);

        currentApplicationListener = onSnapshot(appRef, (docSnap) => {
            if (docSnap.exists()) {
                console.log('Application detail view received real-time update');
                const freshData = docSnap.data();
                
                // Process the fresh data
                const processedApp = processApplicationData(docSnap.id, freshData);
                
                // Update current application
                currentApplication = processedApp;
                
                // Update the view
                renderApplicationDetails();
            }
        }, (error) => {
            console.error("Error listening to application detail:", error);
            showToast('Error loading application details', 'error');
            cleanupDetailListener();
        });
    }

    // Helper function to process application data
    function processApplicationData(id, freshData) {
        const app = {
            id: id,
            firstName: freshData.firstName,
            lastName: freshData.lastName,
            email: freshData.email,
            phone: freshData.phone,
            grade: freshData.grade,
            school: freshData.school,
            gender: freshData.gender,
            selectedSubjects: freshData.selectedSubjects,
            parentName: freshData.parentName,
            parentRelationship: freshData.parentRelationship,
            parentPhone: freshData.parentPhone,
            parentEmail: freshData.parentEmail,
            reportCardUrl: freshData.reportCardUrl,
            idDocumentUrl: freshData.idDocumentUrl,
            status: freshData.status,
            paymentStatus: freshData.paymentStatus,
            paymentPlan: freshData.paymentPlan,
            paymentStartDate: freshData.paymentStartDate,
            enrolmentYear: freshData.enrolmentYear,
            previousEnrolmentYear: freshData.previousEnrolmentYear,
            reEnrolledAt: freshData.reEnrolledAt,
            payments: extractPayments(freshData),
            registrationFee: freshData.registrationFee,
            submittedAt: safeConvertToDate(freshData.submittedAt),
            statusUpdates: freshData.statusUpdates ? freshData.statusUpdates.map(update => ({
                ...update,
                timestamp: safeConvertToDate(update.timestamp)
            })) : []
        };
        
        // Calculate amount paid
        const subjectCount = app.selectedSubjects ? app.selectedSubjects.length : 0;
        const paymentPlan = app.paymentPlan || 'upfront';
        const totalAmount = calculateTotalAmount(subjectCount, paymentPlan, app);
        app.calculatedAmountPaid = calculateAmountPaid(app, totalAmount);
        
        return app;
    }

    // "Returning learner" badge + the collapsible previous-year record. The
    // panel is rebuilt only when a different application is opened (live
    // updates re-render the details but must not reload the history).
    let historyPanelFor = null;
    function renderReEnrolmentInfo(app) {
        const badge = document.getElementById('detailReturningBadge');
        if (badge) badge.hidden = !(enrolmentRules && enrolmentRules.isReturningLearner(app));

        const card = document.getElementById('detailHistoryCard');
        if (!card) return;
        const reEnrolled = Boolean(app.reEnrolledAt) || (enrolmentRules && enrolmentRules.isReturningLearner(app));
        card.hidden = !reEnrolled;
        if (!reEnrolled || historyPanelFor === app.id || !historyPanel) return;
        historyPanelFor = app.id;

        const oldDetails = document.getElementById('detailHistory');
        const details = oldDetails.cloneNode(false); // fresh element: drops the previous learner's listener
        details.open = false;
        details.innerHTML = oldDetails.innerHTML;
        oldDetails.replaceWith(details);
        const body = details.querySelector('#detailHistoryBody');
        body.replaceChildren();
        const appId = app.id;
        historyPanel.mountHistoryPanel(details, body, async () => {
            const { collection, getDocs, db } = window.firebase;
            const snap = await getDocs(collection(db, 'applications', appId, 'history'));
            return snap.docs.map(d => ({ id: d.id, ...d.data() }));
        });
    }

    function renderApplicationDetails() {
        console.log("Entering renderApplicationDetails, currentApplication.payments is:", currentApplication ? currentApplication.payments : 'currentApplication is null/undefined');

        if (!currentApplication) {
            console.error("renderApplicationDetails called but currentApplication is null");
            return;
        }

        // Basic info
        document.getElementById('detailName').textContent = `${currentApplication.firstName || ''} ${currentApplication.lastName || ''}` || 'Not provided';
        document.getElementById('detailEmail').textContent = currentApplication.email || 'N/A';
        document.getElementById('detailPhone').textContent = currentApplication.phone || 'N/A';
        document.getElementById('detailGrade').textContent = currentApplication.grade ? `Grade ${currentApplication.grade}` : 'N/A';
        document.getElementById('detailSchool').textContent = currentApplication.school || 'N/A';
        document.getElementById('detailGender').textContent = currentApplication.gender || 'N/A';
        renderReEnrolmentInfo(currentApplication);

        // Payment info
        const subjectCount = currentApplication.selectedSubjects ? currentApplication.selectedSubjects.length : 0;
        const paymentPlan = currentApplication.paymentPlan || 'upfront';
        const totalAmount = calculateTotalAmount(subjectCount, paymentPlan, currentApplication);
        const amountPaid = currentApplication.calculatedAmountPaid || calculateAmountPaid(currentApplication, totalAmount);
        const balance = totalAmount - amountPaid;

        document.getElementById('detailPaymentStatus').textContent = currentApplication.paymentStatus || PAYMENT_STATUS.PENDING;
        document.getElementById('detailPaymentPlan').textContent = formatPaymentPlan(paymentPlan);
        document.getElementById('detailTotalAmount').textContent = `R${totalAmount.toFixed(2)}`;
        document.getElementById('detailAmountPaid').textContent = `R${amountPaid.toFixed(2)}`;
        document.getElementById('detailBalance').textContent = `R${balance.toFixed(2)}`;
        document.getElementById('detailBalance').style.color = balance > 0 ? 'var(--danger)' : 'var(--success)';

        const lastPaymentDateEl = document.getElementById('detailLastPaymentDate');
        if (lastPaymentDateEl) {
            const lpd = currentApplication.lastPaymentDate
                ? formatDate(new Date(currentApplication.lastPaymentDate))
                : getLastPaymentDate(currentApplication);
            lastPaymentDateEl.textContent = lpd || 'N/A';
        }

        // Subjects
        const subjectsContainer = document.getElementById('detailSubjects');
        subjectsContainer.innerHTML = '';
        if (currentApplication.selectedSubjects && currentApplication.selectedSubjects.length > 0) {
            currentApplication.selectedSubjects.forEach(subject => {
                const subjectTag = document.createElement('span');
                subjectTag.className = 'subject-tag';
                subjectTag.textContent = subject || 'N/A';
                subjectsContainer.appendChild(subjectTag);
            });
        } else {
            const p = document.createElement('p');
            p.textContent = 'No subjects selected';
            subjectsContainer.appendChild(p);
        }

        // Parent info
        document.getElementById('detailParentName').textContent = currentApplication.parentName || 'N/A';
        document.getElementById('detailParentRelationship').textContent = currentApplication.parentRelationship || 'N/A';
        document.getElementById('detailParentPhone').textContent = currentApplication.parentPhone || 'N/A';
        document.getElementById('detailParentEmail').textContent = currentApplication.parentEmail || 'N/A';

        // Document links
        const reportCardLink = document.getElementById('reportCardLink');
        const idDocumentLink = document.getElementById('idDocumentLink');
        if (currentApplication.reportCardUrl) {
            reportCardLink.href = currentApplication.reportCardUrl;
            reportCardLink.style.display = 'inline';
        } else {
            reportCardLink.style.display = 'none';
        }
        if (currentApplication.idDocumentUrl) {
            idDocumentLink.href = currentApplication.idDocumentUrl;
            idDocumentLink.style.display = 'inline';
        } else {
            idDocumentLink.style.display = 'none';
        }

        // Status select
        document.getElementById('statusChangeSelect').value = currentApplication.status || STATUS.SUBMITTED;
        // Deregister (FEES-2027 phase 5b): approved learners who still owe tuition.
        const deregBtn = document.getElementById('deregisterBtn');
        if (deregBtn) deregBtn.hidden = !(overdue && overdue.canDeregister(currentApplication));
        const reregLine = document.getElementById('detailReregistration');
        if (reregLine) {
            const summary = overdue ? overdue.reregistrationSummary(currentApplication) : null;
            reregLine.textContent = summary || '';
            reregLine.hidden = !summary;
        }

        // Payment history and schedule
        renderEnhancedPaymentHistory(currentApplication, totalAmount, amountPaid, balance);
        renderMonthlyPaymentSchedule(currentApplication, paymentPlan, subjectCount);

        // Status history
        const statusHistory = document.getElementById('statusHistory');
        statusHistory.innerHTML = '';
        // An unpaid draft has a submittedAt too: it is "started" until the
        // registration fee is paid (BUG-25).
        const firstEntry = statusHistoryRules ? statusHistoryRules.submissionHistoryEntry(currentApplication) : null;
        if (firstEntry) {
             const statusItem = firstEntry.submitted
                 ? createStatusItem(firstEntry.label, formatDate(firstEntry.date), 'fa-check-circle', 'var(--success)')
                 : createStatusItem(firstEntry.label, formatDate(firstEntry.date), 'fa-clock', 'var(--warning)');
             statusHistory.appendChild(statusItem);
         }
        if (currentApplication.statusUpdates) {
             currentApplication.statusUpdates.forEach(update => {
                 let icon = 'fa-check-circle';
                 let color = 'var(--success)';
                 if (update.status === STATUS.REJECTED) {
                     icon = 'fa-times-circle'; color = 'var(--danger)';
                 } else if (update.status === STATUS.UNDER_REVIEW) {
                     icon = 'fa-clock'; color = 'var(--warning)';
                 }
                 const statusItem = createStatusItem(`Status changed to ${update.status}`, formatDate(update.timestamp), icon, color);
                 statusHistory.appendChild(statusItem);
             });
         }

        // Earlier years: view-only (no edit, status, deregister or Mark as Paid).
        if (archive) archive.applyDetailViewOnly(document.getElementById('applicationDetailSection'), currentApplication);
    }
    
    function renderPayments() {
        const paymentStatusValue = paymentStatusFilter.value || 'all';
        const paymentPlanValue = paymentPlanFilter.value || 'all';
        const searchValue = (paymentSearchInput.value || '').toLowerCase().trim();
        
        const paymentApplications = applications.filter(app => {
            let statusMatch = overdue ? overdue.matchesPaymentFilter(app, paymentStatusValue)
                : paymentStatusValue === 'all' || (app.paymentStatus || PAYMENT_STATUS.PENDING) === paymentStatusValue;
            let planMatch = paymentPlanValue === 'all' || app.paymentPlan === paymentPlanValue;
            let searchMatch = searchValue === '' || 
                `${app.firstName} ${app.lastName}`.toLowerCase().includes(searchValue) ||
                (app.school && app.school.toLowerCase().includes(searchValue));
            
            return statusMatch && planMatch && searchMatch;
        });
        
        paymentsTableBody.innerHTML = '';
        
        if (paymentApplications.length === 0) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 9;
            td.className = 'no-data';
            td.textContent = overdue ? overdue.emptyPaymentsMessage(paymentStatusValue)
                : 'No payment records found. Try resetting the filters.';
            tr.appendChild(td);
            paymentsTableBody.appendChild(tr);
            return;
        }
        
        let totalExpected = 0;
        let totalReceived = 0;
        let totalOutstanding = 0;
        
        paymentApplications.forEach(app => {
            const subjectCount = app.selectedSubjects ? app.selectedSubjects.length : 0;
            const paymentPlan = app.paymentPlan || 'upfront';
            const totalAmount = calculateTotalAmount(subjectCount, paymentPlan, app);
            
            // Use the pre-calculated amount paid that was calculated when loading applications
            const amountPaid = app.calculatedAmountPaid || 0;
            const balance = totalAmount - amountPaid;
            
            totalExpected += totalAmount;
            totalReceived += amountPaid;
            totalOutstanding += balance;
            
            const row = document.createElement('tr');
            
            const tdName = document.createElement('td');
            tdName.textContent = `${app.firstName} ${app.lastName}`;
            row.appendChild(tdName);
            
            const tdGrade = document.createElement('td');
            tdGrade.textContent = `Grade ${app.grade}`;
            row.appendChild(tdGrade);
            
            const tdPlan = document.createElement('td');
            tdPlan.textContent = formatPaymentPlan(paymentPlan);
            row.appendChild(tdPlan);
            
            const tdPaymentStatus = document.createElement('td');
            const spanPaymentStatus = document.createElement('span');
            spanPaymentStatus.className = `status-badge payment-status-${app.paymentStatus || PAYMENT_STATUS.PENDING}`;
            spanPaymentStatus.textContent = app.paymentStatus || PAYMENT_STATUS.PENDING;
            tdPaymentStatus.appendChild(spanPaymentStatus);
            const overdueTag = overdue && overdue.overdueBadge(app);
            if (overdueTag) {
                tdPaymentStatus.appendChild(document.createTextNode(' '));
                tdPaymentStatus.appendChild(overdueTag);
            }
            row.appendChild(tdPaymentStatus);
            
            const tdTotalAmount = document.createElement('td');
            tdTotalAmount.textContent = `R${totalAmount.toFixed(2)}`;
            row.appendChild(tdTotalAmount);
            
            const tdAmountPaid = document.createElement('td');
            tdAmountPaid.textContent = `R${amountPaid.toFixed(2)}`;
            row.appendChild(tdAmountPaid);
            
            const tdBalance = document.createElement('td');
            tdBalance.textContent = `R${balance.toFixed(2)}`;
            tdBalance.style.color = balance > 0 ? 'var(--danger)' : 'var(--success)';
            row.appendChild(tdBalance);
            
            const tdLastPayment = document.createElement('td');
            tdLastPayment.textContent = getLastPaymentDate(app);
            row.appendChild(tdLastPayment);
            
            const tdActions = document.createElement('td');
            const button = document.createElement('button');
            button.className = 'btn btn-outline view-app-btn';
            button.dataset.id = app.id;
            const i = document.createElement('i');
            i.className = 'fas fa-eye';
            button.appendChild(i);
            button.appendChild(document.createTextNode(' View'));
            tdActions.appendChild(button);
            row.appendChild(tdActions);
            
            paymentsTableBody.appendChild(row);
        });
        
        // Update payment summary
        document.getElementById('totalExpectedRevenue').textContent = `R${totalExpected.toFixed(2)}`;
        document.getElementById('totalReceived').textContent = `R${totalReceived.toFixed(2)}`;
        document.getElementById('totalOutstanding').textContent = `R${totalOutstanding.toFixed(2)}`;
        
        document.querySelectorAll('#paymentsTableBody .view-app-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const appId = btn.getAttribute('data-id');
                viewApplication(appId);
            });
        });
    }
    
    // Total tuition in rands.
    // With the application, months waived on re-registration are taken off
    // (feeRules.planTotalCents, the server's twin).
    function calculateTotalAmount(subjectCount, paymentPlan, app = null) {
        if (subjectCount === 0 || !feeRules) return 0;
        const cents = app
            ? feeRules.planTotalCents({ ...app, paymentPlan }, paymentPlan)
            : feeRules.subjectTotalCents(subjectCount, paymentPlan);
        if (!cents) {
             console.warn(`Missing fee structure for count: ${subjectCount}, plan: ${paymentPlan}`);
             return 0;
        }
        return cents / 100;
    }
    
    function calculateAmountPaid(app, totalAmount) {
        if (app.paymentStatus === PAYMENT_STATUS.FULLY_PAID) {
            return totalAmount;
        }

        let amountPaid = 0;

        // All entries in app.payments are tuition payments — the application fee is
        // tracked only via paymentStatus and is never written to this object.
        if (app.payments && Object.keys(app.payments).length > 0) {
            Object.values(app.payments).forEach(payment => {
                if (payment.paid && typeof payment.amount === 'number') {
                    amountPaid += payment.amount;
                }
            });
        }

        return amountPaid;
    }
    
    function formatPaymentPlan(plan) {
        const planNames = {
            'upfront': 'Upfront Payment',
            'sixMonths': '6 Months Installment',
            'tenMonths': '10 Months Installment'
        };
        return planNames[plan] || plan || 'N/A';
    }
    
    function getLastPaymentDate(app) {
        // Check structured payments first
        if (!app.payments || Object.keys(app.payments).length === 0) return 'N/A';
        
        const paidPayments = Object.values(app.payments).filter(p => p.paid && p.paidAt);
        if (paidPayments.length === 0) return 'N/A';
        
        const lastPayment = paidPayments.reduce((latest, payment) => {
            const paymentDate = new Date(payment.paidAt);
            return paymentDate > latest ? paymentDate : latest;
        }, new Date(0));
        
        return formatDate(lastPayment);
    }
    
    function filterApplications() {
        const statusValue = statusFilter.value || 'all';
        const gradeValue = gradeFilter.value || 'all';
        const paymentValue = paymentFilter.value || 'all';
        const searchValue = (searchInput.value || '').toLowerCase().trim();
        
        console.log('Filtering applications. Total apps:', applications.length);
        console.log('Filters:', { statusValue, gradeValue, paymentValue, searchValue });
        
        // Always filter from the full applications array
        filteredApplications = applications.filter(app => {
            let statusMatch = statusValue === 'all' || (app.status || STATUS.SUBMITTED) === statusValue;
            let gradeMatch = gradeValue === 'all' || (app.grade && app.grade.toString() === gradeValue);
            let paymentMatch = paymentValue === 'all' || (app.paymentStatus || PAYMENT_STATUS.PENDING) === paymentValue;
            let searchMatch = searchValue === '' || 
                `${app.firstName} ${app.lastName}`.toLowerCase().includes(searchValue) ||
                (app.school && app.school.toLowerCase().includes(searchValue)) ||
                (app.selectedSubjects && app.selectedSubjects.join(',').toLowerCase().includes(searchValue)) ||
                (app.status || STATUS.SUBMITTED).toLowerCase().includes(searchValue);
            
            return statusMatch && gradeMatch && paymentMatch && searchMatch;
        });
        
        console.log('Filtered applications count:', filteredApplications.length);
        
        currentPage = 1;
        renderApplications();
        updatePagination();
    }
    
    function updatePagination() {
        const totalPages = filteredApplications.length > 0 ? Math.ceil(filteredApplications.length / APPLICATIONS_PER_PAGE) : 1;
        pageInfo.textContent = `Page ${currentPage} of ${totalPages}`;
        
        prevPageBtn.disabled = currentPage === 1;
        nextPageBtn.disabled = currentPage === totalPages || filteredApplications.length === 0;
    }
    
    function goToPrevPage() {
        if (currentPage > 1) {
            currentPage--;
            renderApplications();
            updatePagination();
        }
    }
    
    function goToNextPage() {
        const totalPages = Math.ceil(filteredApplications.length / APPLICATIONS_PER_PAGE);
        
        if (currentPage < totalPages) {
            currentPage++;
            renderApplications();
            updatePagination();
        }
    }
    
    function renderEnhancedPaymentHistory(app, totalAmount, amountPaid, balance) {
        const paymentHistory = document.getElementById('paymentHistory');
        const paymentTotalDue = document.getElementById('paymentTotalDue');
        const paymentTotalPaid = document.getElementById('paymentTotalPaid');
        const paymentRemainingBalance = document.getElementById('paymentRemainingBalance');
        
        paymentTotalDue.textContent = `R${totalAmount.toFixed(2)}`;
        paymentTotalPaid.textContent = `R${amountPaid.toFixed(2)}`;
        paymentRemainingBalance.textContent = `R${balance.toFixed(2)}`;
        paymentRemainingBalance.style.color = balance > 0 ? 'var(--danger)' : 'var(--success)';
        
        paymentHistory.innerHTML = '';
        
        // Show application fee payment if applicable
        if (app.paymentStatus === PAYMENT_STATUS.APPLICATION_PAID || app.paymentStatus === PAYMENT_STATUS.FULLY_PAID) {
            const regFee = registrationFeeDescription(app);
            const paymentItem = document.createElement('div');
            paymentItem.className = 'payment-item detailed';
            paymentItem.innerHTML = `
                <div class="payment-info">
                    <div class="payment-header">
                        <span class="payment-title">Registration Fee</span>
                        <span class="payment-amount">R${regFee.amount.toFixed(2)}</span>
                    </div>
                    <div class="payment-details">
                        <span class="payment-date">${sanitizeHtml(regFee.detail)}</span>
                        <span class="payment-status paid">Paid</span>
                    </div>
                </div>
                <button class="btn btn-outline view-payment-details" data-type="application" data-amount="${regFee.amount.toFixed(2)}">
                    <i class="fas fa-info-circle"></i> Details
                </button>
            `;
            paymentHistory.appendChild(paymentItem);
        }
        
        // Show structured payments
        if (app.payments && Object.keys(app.payments).length > 0) {
            Object.entries(app.payments).forEach(([monthKey, payment]) => {
                const monthName = formatMonthKey(monthKey);
                const paymentItem = document.createElement('div');
                paymentItem.className = `payment-item detailed ${payment.paid ? 'paid' : 'pending'}`;
                
                paymentItem.innerHTML = `
                    <div class="payment-info">
                        <div class="payment-header">
                            <span class="payment-title">${sanitizeHtml(monthName)} Installment</span>
                            <span class="payment-amount">R${payment.amount?.toFixed(2) || '0.00'}</span>
                        </div>
                        <div class="payment-details">
                            <span class="payment-date">${payment.paid ? `Paid on ${sanitizeHtml(formatDate(payment.paidAt))}` : 'Pending Payment'}</span>
                            <span class="payment-status ${payment.paid ? 'paid' : 'pending'}">${payment.paid ? 'Paid' : 'Pending'}</span>
                        </div>
                    </div>
                    ${payment.paid ? `
                    <button class="btn btn-outline view-payment-details"
                            data-type="monthly"
                            data-month="${sanitizeHtml(monthName)}"
                            data-amount="${payment.amount}"
                            data-date="${sanitizeHtml(payment.paidAt)}"
                            data-reference="${sanitizeHtml(payment.reference || 'N/A')}">
                        <i class="fas fa-info-circle"></i> Details
                    </button>
                    ` : '<span class="payment-pending">Awaiting Payment</span>'}
                `;
                paymentHistory.appendChild(paymentItem);
            });
        }
        
        // Show upfront payment if applicable
        if (app.paymentPlan === 'upfront' && app.paymentStatus === PAYMENT_STATUS.FULLY_PAID) {
            const upfrontAmount = totalAmount;
            
            if (upfrontAmount > 0) {
                const paymentItem = document.createElement('div');
                paymentItem.className = 'payment-item detailed paid';
                paymentItem.innerHTML = `
                    <div class="payment-info">
                        <div class="payment-header">
                            <span class="payment-title">Upfront Tuition Payment</span>
                            <span class="payment-amount">R${upfrontAmount.toFixed(2)}</span>
                        </div>
                        <div class="payment-details">
                            <span class="payment-date">Full payment completed</span>
                            <span class="payment-status paid">Paid</span>
                        </div>
                    </div>
                    <button class="btn btn-outline view-payment-details" data-type="upfront" data-amount="${upfrontAmount}">
                        <i class="fas fa-info-circle"></i> Details
                    </button>
                `;
                paymentHistory.appendChild(paymentItem);
            }
        }
        
        if (paymentHistory.children.length === 0) {
            const p = document.createElement('p');
            p.className = 'no-data';
            p.textContent = 'No payment history available';
            paymentHistory.appendChild(p);
        }
        
        // Add click listeners to view details buttons
        document.querySelectorAll('.view-payment-details').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const type = btn.getAttribute('data-type');
                const amount = btn.getAttribute('data-amount');
                const month = btn.getAttribute('data-month');
                const date = btn.getAttribute('data-date');
                const reference = btn.getAttribute('data-reference');
                
                showPaymentDetails(type, amount, month, date, reference);
            });
        });
    }
    
    // What the learner paid to register, in rands, with the student-card
    // breakdown when the server recorded one (none was recorded before 2027).
    function registrationFeeDescription(app) {
        const amount = feeRules ? feeRules.registrationFeeShownCents(app) / 100 : 0;
        const rf = app.registrationFee;
        const detail = rf && typeof rf.studentCard === 'number' && rf.studentCard > 0
            ? `R${rf.registration.toFixed(2)} registration + R${rf.studentCard.toFixed(2)} student card (AMSA app)`
            : 'Paid on application submission';
        return { amount, detail };
    }

    function renderMonthlyPaymentSchedule(app, paymentPlan, subjectCount) {
        const monthlyScheduleCard = document.getElementById('monthlyPaymentScheduleCard');
        const monthlyPaymentGrid = document.getElementById('monthlyPaymentGrid');

        if ((paymentPlan === 'sixMonths' || paymentPlan === 'tenMonths') && subjectCount > 0) {
            monthlyScheduleCard.style.display = 'block';
            monthlyPaymentGrid.innerHTML = '';

            const feeData = calculateTotalAmount(subjectCount, paymentPlan);
            if (feeData === 0) {
                 console.warn("Total amount is 0, cannot render monthly schedule.");
                 monthlyScheduleCard.style.display = 'none';
                 return;
            }
            const monthlyCents = feeRules.monthlyInstalmentCents(subjectCount, paymentPlan);

            // The schedule the server enforces: Jan-Nov for enrolment-year
            // applications (November can carry several instalments), N months
            // from the start month for legacy ones.
            const startIso = app.paymentStartDate && !isNaN(new Date(app.paymentStartDate).getTime())
                ? app.paymentStartDate
                : new Date().toISOString();
            const schedule = feeRules.getScheduledMonthKeys(startIso, paymentPlan, app.enrolmentYear);
            if (schedule.length === 0) {
                monthlyPaymentGrid.innerHTML = "<p>No monthly schedule: monthly plans aren't available from December, so this learner must pay upfront.</p>";
                return;
            }

            // What has actually been paid and what is left (6-month amounts are flexible).
            const summary = feeRules.tuitionSummary({ ...app, paymentPlan });
            const summaryEl = document.createElement('div');
            summaryEl.className = 'payment-schedule-summary';
            summaryEl.style.gridColumn = '1 / -1';
            summaryEl.innerHTML = `<strong>Total ${feeRules.formatRands(summary.totalCents)}</strong> · ` +
                `Paid ${feeRules.formatRands(summary.paidCents)} · ` +
                `<strong>Balance ${feeRules.formatRands(summary.balanceCents)}</strong>` +
                (paymentPlan === 'sixMonths' ? ' · Flexible plan: from R250 a month, the last month clears the balance' : '');
            monthlyPaymentGrid.appendChild(summaryEl);

            // Months waived on re-registration: shown to admins (labelled,
            // nothing to mark as paid), never to the learner.
            const waived = feeRules.waivedKeySet(app, schedule);

            schedule.forEach((month) => {
                const monthName = month.label;
                const monthKey = month.key;
                if (waived.has(monthKey) && !(app.payments && app.payments[monthKey] && app.payments[monthKey].paid === true)) {
                    const waivedCard = document.createElement('div');
                    waivedCard.className = 'monthly-payment-card waived';
                    waivedCard.innerHTML = `
                        <div class="payment-month-header">
                            <h4>${sanitizeHtml(monthName)}</h4>
                            <span class="payment-status-badge">Waived (re-registration)</span>
                        </div>
                        <div class="payment-month-details">
                            <div class="payment-expected">Not charged: waived when the learner paid the re-registration fee</div>
                        </div>
                    `;
                    monthlyPaymentGrid.appendChild(waivedCard);
                    return;
                }

                let payment = null;
                if (app.payments && typeof app.payments === 'object') {
                    payment = app.payments[monthKey];
                }

                const isPaid = payment?.paid === true;
                // 6-month: the suggestion and limits for an unpaid month; paid
                // months show what was actually paid.
                const bounds = (!isPaid && paymentPlan === 'sixMonths')
                    ? feeRules.flexibleMonthBounds({ ...app, paymentPlan }, schedule, monthKey)
                    : null;
                const expectedCents = bounds ? bounds.suggestedCents : monthlyCents * month.instalments;
                const monthlyAmount = isPaid && typeof payment.amount === 'number' ? payment.amount : expectedCents / 100;

                const paymentCard = document.createElement('div');
                paymentCard.className = `monthly-payment-card ${isPaid ? 'paid' : 'pending'}`;
                
                let paymentDetails = '';
                if (payment?.paid) {
                    paymentDetails = `
                        <div class="payment-paid-date">Paid: ${payment.paidAt ? sanitizeHtml(formatDate(payment.paidAt)) : 'N/A'}</div>
                        <div class="payment-reference">Ref: ${sanitizeHtml(payment.reference || 'N/A')}</div>
                    `;
                } else if (bounds) {
                    paymentDetails = `
                        <div class="payment-expected">Expected: 15 ${monthName}</div>
                        <div class="payment-expected">${bounds.balanceCents === 0 ? 'Nothing left to pay'
                            : bounds.isLast ? 'Last month: clears the balance'
                            : `Suggested · min ${feeRules.formatRands(bounds.minCents)}, max ${feeRules.formatRands(bounds.maxCents)}`}</div>
                    `;
                } else {
                    paymentDetails = `
                        <div class="payment-expected">Expected: 15 ${monthName}</div>
                        ${month.instalments > 1 ? `<div class="payment-expected">Covers ${month.instalments} instalments</div>` : ''}
                    `;
                }
                
                paymentCard.innerHTML = `
                    <div class="payment-month-header">
                        <h4>${monthName}</h4>
                        <span class="payment-status-badge ${isPaid ? 'paid' : 'pending'}">
                            ${isPaid ? '✓ Paid' : 'Pending'}
                        </span>
                    </div>
                    <div class="payment-month-details">
                        <div class="payment-amount">R${monthlyAmount.toFixed(2)}</div>
                        ${paymentDetails}
                    </div>
                    <div class="payment-month-actions">
                        ${!isPaid ? `
                        <button class="btn btn-primary mark-as-paid-btn"
                                data-month="${monthName}"
                                data-amount="${monthlyAmount.toFixed(2)}">
                            Mark as Paid
                        </button>
                        ` : `
                        <button class="btn btn-outline view-payment-btn"
                                data-month="${sanitizeHtml(monthName)}"
                                data-amount="${monthlyAmount.toFixed(2)}"
                                data-date="${sanitizeHtml(payment?.paidAt || '')}"
                                data-reference="${sanitizeHtml(payment?.reference || 'N/A')}">
                            View Details
                        </button>
                        `}
                    </div>
                `;
                monthlyPaymentGrid.appendChild(paymentCard);
            });

        } else {
            console.log('Not rendering monthly schedule (not installment plan or zero subjects). Plan:', paymentPlan, 'Subjects:', subjectCount);
            monthlyScheduleCard.style.display = 'none';
        }
    }
    
    async function markPaymentAsPaid(month, amount) {
        if (refuseIfArchived()) return;
        if (!currentApplication) {
            showToast('No application selected', 'error');
            return;
        }
        
        try {
            showLoading(true);
            const { doc, updateDoc, serverTimestamp } = window.firebase;
            const appRef = doc(window.firebase.db, "applications", currentApplication.id);
            const monthKey = month.toLowerCase().replace(/ /g, '_');

            // Fresh read before deciding the amount and status — avoids stale in-memory data
            const freshSnap = await window.firebase.getDoc(appRef);
            const freshData = freshSnap.exists() ? freshSnap.data() : { ...currentApplication };
            const plan = freshData.paymentPlan || currentApplication.paymentPlan || 'sixMonths';
            const start = freshData.paymentStartDate || new Date().toISOString();
            const schedule = feeRules.getScheduledMonthKeys(start, plan, freshData.enrolmentYear);

            let amountNum = parseFloat(amount);
            if (plan === 'sixMonths') {
                // Flexible plan: the admin types what was received; same limits as the server.
                const bounds = feeRules.flexibleMonthBounds({ ...freshData, paymentPlan: plan }, schedule, monthKey);
                if (!bounds) {
                    showToast(`${month} is already paid or isn't in this learner's schedule. Refresh to see the latest.`, 'error');
                    return;
                }
                showLoading(false);
                const typed = prompt(
                    `Amount received for ${month} (R).\n` + (bounds.isLast
                        ? `Last month: must clear the balance of ${feeRules.formatRands(bounds.balanceCents)}.`
                        : `Min ${feeRules.formatRands(bounds.minCents)}, max ${feeRules.formatRands(bounds.maxCents)} (the balance).`),
                    (bounds.suggestedCents / 100).toFixed(2));
                if (typed === null) return;
                const check = feeRules.checkFlexibleAmount(typed, bounds);
                if (!check.ok) {
                    showToast(check.error, 'error');
                    return;
                }
                amountNum = check.cents / 100;
            }

            showLoading(false);
            if (!confirm(`Mark ${month} payment of R${amountNum.toFixed(2)} as paid for ${currentApplication.firstName} ${currentApplication.lastName}?`)) {
                return;
            }
            showLoading(true);
            const paymentDate = new Date().toISOString();
            
            const updateData = {
                [`payments.${monthKey}`]: {
                    amount: amountNum,
                    paid: true,
                    paidAt: paymentDate,
                    reference: `Admin marked as paid on ${formatDate(new Date())}`,
                    method: 'admin',
                    markedBy: adminName.textContent,
                    markedAt: paymentDate
                },
                lastPaymentDate: paymentDate,
                updatedAt: serverTimestamp()
            };
            
            // 6-month: fully paid when the balance reaches R0; 10-month: when every month is paid.
            const freshPayments = { ...(freshData.payments || {}), [monthKey]: { paid: true, amount: amountNum } };
            const allPaid = plan === 'sixMonths'
                ? feeRules.tuitionSummary({ ...freshData, paymentPlan: plan, payments: freshPayments }).balanceCents === 0
                : schedule.length > 0 && schedule.every(m => freshPayments[m.key]?.paid === true);
            if (allPaid) {
                updateData.paymentStatus = PAYMENT_STATUS.FULLY_PAID;
            } else if (currentApplication.paymentStatus === PAYMENT_STATUS.PENDING) {
                updateData.paymentStatus = PAYMENT_STATUS.APPLICATION_PAID;
            }

            await updateDoc(appRef, updateData);
            
            showToast(`${month} payment marked as paid`, 'success');
            
            // Refresh the application view
            viewApplication(currentApplication.id, detailOpenedFrom);
            
        } catch (error) {
            console.error('Error marking payment as paid:', error);
            showToast('Failed to mark payment as paid: ' + error.message, 'error');
        } finally {
            showLoading(false);
        }
    }
    
    function showPaymentDetails(type, amount, month, date, reference) {
        if (!paymentDetailModal) return;
        
        const modalStudentName = document.getElementById('modalStudentName');
        const modalPaymentFor = document.getElementById('modalPaymentFor');
        const modalPaymentAmount = document.getElementById('modalPaymentAmount');
        const modalPaymentDate = document.getElementById('modalPaymentDate');
        const modalPaymentMethod = document.getElementById('modalPaymentMethod');
        const modalPaymentReference = document.getElementById('modalPaymentReference');
        const modalPaymentStatus = document.getElementById('modalPaymentStatus');
        
        if (!currentApplication) return;
        
        modalStudentName.textContent = `${currentApplication.firstName} ${currentApplication.lastName}`;
        modalPaymentAmount.textContent = `R${parseFloat(amount).toFixed(2)}`;
        modalPaymentMethod.textContent = 'Admin';
        modalPaymentReference.textContent = reference || 'N/A';
        modalPaymentStatus.textContent = 'Completed';
        
        switch (type) {
            case 'application':
                modalPaymentFor.textContent = 'Application Fee';
                modalPaymentDate.textContent = 'Paid on application submission';
                break;
            case 'upfront':
                modalPaymentFor.textContent = 'Upfront Tuition Payment';
                modalPaymentDate.textContent = 'Full payment completed';
                break;
            case 'monthly':
                modalPaymentFor.textContent = `${month} Installment`;
                modalPaymentDate.textContent = formatDate(date);
                break;
            default:
                modalPaymentFor.textContent = type || 'Payment';
                modalPaymentDate.textContent = formatDate(date);
        }
        
        paymentDetailModal.style.display = 'flex';
    }
    
    function formatMonthKey(monthKey) {
        return monthKey.split('_')
            .map(word => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
    }
    
    
    function createStatusItem(text, dateText, iconClass, color) {
        const statusItem = document.createElement('div');
        statusItem.className = 'status-item';
        
        const i = document.createElement('i');
        i.className = `fas ${iconClass}`;
        i.style.color = color;
        
        const contentDiv = document.createElement('div');
        contentDiv.className = 'status-content';
        
        const p = document.createElement('p');
        p.textContent = text;
        
        const span = document.createElement('span');
        span.className = 'status-date';
        span.textContent = dateText;
        
        contentDiv.appendChild(p);
        contentDiv.appendChild(span);
        
        statusItem.appendChild(i);
        statusItem.appendChild(contentDiv);
        
        return statusItem;
    }
    
    // Edit Application Functions
    function openEditModal() {
        if (refuseIfArchived()) return;
        if (!currentApplication) {
            showToast('No application selected', 'error');
            return;
        }
        
        // Populate form fields
        editFirstName.value = currentApplication.firstName || '';
        editLastName.value = currentApplication.lastName || '';
        editEmail.value = currentApplication.email || '';
        editPhone.value = currentApplication.phone || '';
        editGrade.value = currentApplication.grade || '8';
        editSchool.value = currentApplication.school || '';
        editPaymentPlan.value = currentApplication.paymentPlan || 'upfront';
        editPaymentStatus.value = currentApplication.paymentStatus || PAYMENT_STATUS.PENDING;
        editParentName.value = currentApplication.parentName || '';
        editParentPhone.value = currentApplication.parentPhone || '';
        
        // Populate subjects
        populateEditSubjects(currentApplication.grade, currentApplication.selectedSubjects);
        
        editApplicationModal.style.display = 'flex';
    }
    
    function populateEditSubjects(grade, selectedSubjects = []) {
        if (!editSubjectsContainer) return;
        
        editSubjectsContainer.innerHTML = '';
        
        const subjects = SUBJECTS_BY_GRADE[grade] || [];
        
        subjects.forEach(subject => {
            const isSelected = selectedSubjects.includes(subject);
            
            const subjectItem = document.createElement('div');
            subjectItem.className = 'subject-check-item';
            subjectItem.innerHTML = `
                <input type="checkbox" id="edit_subject_${subject.replace(/\s+/g, '_')}" 
                       value="${subject}" ${isSelected ? 'checked' : ''}>
                <label for="edit_subject_${subject.replace(/\s+/g, '_')}">${subject}</label>
            `;
            editSubjectsContainer.appendChild(subjectItem);
        });
    }
    
    // Add event listener for grade change in edit modal
    if (editGrade) {
        editGrade.addEventListener('change', () => {
            populateEditSubjects(editGrade.value, currentApplication?.selectedSubjects || []);
        });
    }
    
    async function saveEditedApplication() {
        if (refuseIfArchived()) return;
        if (!currentApplication) return;
        
        const updatedData = {
            firstName: editFirstName.value.trim(),
            lastName: editLastName.value.trim(),
            email: editEmail.value.trim(),
            phone: editPhone.value.trim(),
            grade: editGrade.value,
            school: editSchool.value.trim(),
            paymentPlan: editPaymentPlan.value,
            paymentStatus: editPaymentStatus.value,
            parentName: editParentName.value.trim(),
            parentPhone: editParentPhone.value.trim(),
            updatedAt: window.firebase.serverTimestamp ? window.firebase.serverTimestamp() : new Date()
        };
        
        // Validate required fields
        if (!updatedData.firstName || !updatedData.lastName || !updatedData.email || !updatedData.phone) {
            showToast('First name, last name, email, and phone are required', 'error');
            return;
        }

        // Get selected subjects
        const selectedSubjects = [];
        document.querySelectorAll('#editSubjectsContainer input[type="checkbox"]:checked').forEach(checkbox => {
            selectedSubjects.push(checkbox.value);
        });

        if (selectedSubjects.length === 0) {
            showToast('At least one subject must be selected', 'error');
            return;
        }

        updatedData.selectedSubjects = selectedSubjects;

        if (!confirm('Save changes to this application?')) {
            return;
        }
        
        try {
            showLoading(true);
            const { doc, updateDoc } = window.firebase;
            const appRef = doc(window.firebase.db, "applications", currentApplication.id);
            
            await updateDoc(appRef, updatedData);
            
            showToast('Application updated successfully', 'success');
            editApplicationModal.style.display = 'none';
            
            // Refresh the application view
            viewApplication(currentApplication.id, detailOpenedFrom);
            
        } catch (error) {
            console.error('Error updating application:', error);
            showToast('Failed to update application: ' + error.message, 'error');
        } finally {
            showLoading(false);
        }
    }
    
    async function updateApplicationStatus() {
        if (!currentApplication || !checkFirebaseAvailability()) return;
        
        const newStatus = statusChangeSelect.value;
        if (newStatus === currentApplication.status) {
            showToast(`Status is already set to ${newStatus}`, 'info');
            return;
        }
        if (!confirm(`Are you sure you want to change the status to ${newStatus}?`)) {
            return;
        }
        await applyStatusChange(newStatus);
    }

    // Deregister: never automatic (owner, 2026-12-08). The confirmation names
    // the overdue months and the R150 re-registration fee; the learner pays
    // it from their dashboard (verifyPaystackPayment approves them again).
    async function deregisterCurrentLearner() {
        if (!currentApplication || !checkFirebaseAvailability() || !overdue) return;
        if (!overdue.canDeregister(currentApplication)) {
            showToast('Only approved learners who still owe tuition can be deregistered.', 'info');
            return;
        }
        if (!confirm(overdue.deregisterConfirmText(currentApplication))) return;
        await applyStatusChange('deregistered');
        statusChangeSelect.value = currentApplication.status || STATUS.SUBMITTED;
        const deregBtn = document.getElementById('deregisterBtn');
        if (deregBtn) deregBtn.hidden = !overdue.canDeregister(currentApplication);
    }

    // Writes a status change with its statusUpdates entry and refreshes the
    // list and cache. Callers confirm with the admin first.
    async function applyStatusChange(newStatus) {
        if (refuseIfArchived()) return;
        try {
            showLoading(true);
            const { doc, updateDoc, serverTimestamp, arrayUnion } = window.firebase;
            
            const currentTimestamp = new Date();
            
            const statusUpdate = {
                status: newStatus,
                timestamp: currentTimestamp,
                updatedBy: adminName.textContent
            };
            
            const updateData = {
                status: newStatus,
                lastStatusUpdateTimestamp: serverTimestamp(),
                updatedAt: serverTimestamp()
            };
            
            if (arrayUnion) {
                updateData.statusUpdates = arrayUnion(statusUpdate);
            } else {
                const appRef = doc(window.firebase.db, "applications", currentApplication.id);
                const docSnap = await window.firebase.getDoc(appRef);
                if (docSnap.exists()) {
                    const existingData = docSnap.data();
                    const existingUpdates = existingData.statusUpdates || [];
                    updateData.statusUpdates = [...existingUpdates, statusUpdate];
                } else {
                    updateData.statusUpdates = [statusUpdate];
                }
            }
            
            const appRef = doc(window.firebase.db, "applications", currentApplication.id);
            await updateDoc(appRef, updateData);
            
            currentApplication.status = newStatus;
            const appIndex = applications.findIndex(app => app.id === currentApplication.id);
            if (appIndex !== -1) {
                applications[appIndex].status = newStatus;
                if (!applications[appIndex].statusUpdates) {
                    applications[appIndex].statusUpdates = [];
                }
                applications[appIndex].statusUpdates.push({
                    status: newStatus,
                    timestamp: currentTimestamp,
                    updatedBy: adminName.textContent
                });
            }
            
            localStorage.setItem('cachedApplications', JSON.stringify({
                data: allApplications.map(app => ({
                    ...app,
                    submittedAt: app.submittedAt.toISOString(),
                    statusUpdates: app.statusUpdates ? app.statusUpdates.map(update => ({
                        ...update,
                        timestamp: update.timestamp.toISOString()
                    })) : [],
                    calculatedAmountPaid: app.calculatedAmountPaid
                })),
                timestamp: Date.now()
            }));

            updateStats();
            filterApplications();
            
            alert(`Application status updated to ${newStatus}`);
            
            if (newStatus === 'approved') {
                showToast('Student can now proceed with tuition payments', 'success');
            }
            
        } catch (error) {
            console.error("Error updating application status:", error);
            alert("Failed to update application status: " + error.message);
        } finally {
            showLoading(false);
        }
    }
    
    function downloadApplicationPDF() {
        if (!currentApplication) return;
        
        const { jsPDF } = window.jspdf;
        if (!jsPDF) {
            alert("PDF library not loaded. Please try again.");
            return;
        }
        
        const doc = new jsPDF();
        let y = 10;
        
        doc.setFontSize(16);
        doc.text(`Application Details: ${currentApplication.firstName} ${currentApplication.lastName}`, 10, y);
        y += 10;
        
        doc.setFontSize(12);
        y = addPdfText(doc, `Email: ${currentApplication.email || 'N/A'}`, 10, y);
        y = addPdfText(doc, `Phone: ${currentApplication.phone || 'N/A'}`, 10, y);
        y = addPdfText(doc, `Grade: ${currentApplication.grade || 'N/A'}`, 10, y);
        y = addPdfText(doc, `School: ${currentApplication.school || 'N/A'}`, 10, y);
        y = addPdfText(doc, `Gender: ${currentApplication.gender || 'N/A'}`, 10, y);
        
        y = addPdfText(doc, 'Payment Information:', 10, y);
        y = addPdfText(doc, `Status: ${currentApplication.paymentStatus || 'Pending'}`, 15, y, 5);
        y = addPdfText(doc, `Plan: ${formatPaymentPlan(currentApplication.paymentPlan || 'upfront')}`, 15, y, 5);
        
        y = addPdfText(doc, 'Subjects:', 10, y);
        if (currentApplication.selectedSubjects) {
            currentApplication.selectedSubjects.forEach(subject => {
                y = addPdfText(doc, `- ${subject}`, 15, y, 5);
            });
        } else {
            y = addPdfText(doc, 'No subjects selected', 15, y, 5);
        }
        
        y = addPdfText(doc, 'Parent/Guardian Information:', 10, y);
        y = addPdfText(doc, `Name: ${currentApplication.parentName || 'N/A'}`, 10, y);
        y = addPdfText(doc, `Relationship: ${currentApplication.parentRelationship || 'N/A'}`, 10, y);
        y = addPdfText(doc, `Phone: ${currentApplication.parentPhone || 'N/A'}`, 10, y);
        y = addPdfText(doc, `Email: ${currentApplication.parentEmail || 'N/A'}`, 10, y);
        
        doc.save(`application_${currentApplication.id}.pdf`);
    }
    
    function addPdfText(doc, text, x, y, increment = 10) {
        const lines = doc.splitTextToSize(text, 180);
        doc.text(lines, x, y);
        return y + (lines.length * increment);
    }
    
    function formatDate(date) {
        if (!date) return 'N/A';
        
        try {
            const dateObj = typeof date === 'string' ? new Date(date) : date;
            if (isNaN(dateObj.getTime())) return 'N/A';
            return dateObj.toLocaleDateString('en-US', {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            });
        } catch (error) {
            console.warn("Invalid date format:", date);
            return 'N/A';
        }
    }
    
    // Loading Functions
    function showLoading(show) {
        let loadingElement = document.getElementById('loadingIndicator');
        if (!loadingElement && show) {
            loadingElement = document.createElement('div');
            loadingElement.id = 'loadingIndicator';
            loadingElement.className = 'loading-indicator';
            loadingElement.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Loading...';
            document.body.appendChild(loadingElement);
        } else if (loadingElement && !show) {
            loadingElement.remove();
        }
    }

    function showDashboardLoading(show) {
        let loadingElement = document.getElementById('dashboardLoadingIndicator');
        
        if (show) {
            if (!loadingElement) {
                loadingElement = document.createElement('div');
                loadingElement.id = 'dashboardLoadingIndicator';
                loadingElement.className = 'dashboard-loading';
                loadingElement.style.cssText = `
                    position: fixed;
                    top: 0;
                    left: 0;
                    right: 0;
                    bottom: 0;
                    background: rgba(255, 255, 255, 0.95);
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: center;
                    z-index: 9999;
                `;
                loadingElement.innerHTML = `
                    <div style="text-align: center;">
                        <i class="fas fa-spinner fa-spin fa-3x" style="color: var(--primary); margin-bottom: 20px;"></i>
                        <h3 style="color: var(--primary); margin-bottom: 10px;">Loading Admin Portal</h3>
                        <p style="color: var(--text-secondary);">Loading your dashboard...</p>
                    </div>
                `;
                document.body.appendChild(loadingElement);
            }
            loadingElement.style.display = 'flex';
        } else if (loadingElement) {
            loadingElement.style.display = 'none';
            setTimeout(() => {
                if (loadingElement && loadingElement.parentNode) {
                    loadingElement.parentNode.removeChild(loadingElement);
                }
            }, 500);
        }
    }

    function showApplicationDetailLoading(show) {
        const detailSection = document.getElementById('applicationDetailSection');
        if (!detailSection) return;
        
        if (show) {
            // Add loading overlay
            let loadingOverlay = detailSection.querySelector('.detail-loading-overlay');
            if (!loadingOverlay) {
                loadingOverlay = document.createElement('div');
                loadingOverlay.className = 'detail-loading-overlay';
                loadingOverlay.style.cssText = `
                    position: absolute;
                    top: 0;
                    left: 0;
                    right: 0;
                    bottom: 0;
                    background: rgba(255, 255, 255, 0.8);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    z-index: 100;
                `;
                loadingOverlay.innerHTML = '<i class="fas fa-spinner fa-spin fa-2x" style="color: var(--primary);"></i>';
                detailSection.style.position = 'relative';
                detailSection.appendChild(loadingOverlay);
            }
            loadingOverlay.style.display = 'flex';
        } else {
            const loadingOverlay = detailSection.querySelector('.detail-loading-overlay');
            if (loadingOverlay) {
                loadingOverlay.style.display = 'none';
            }
        }
    }

    function showToast(message, type = 'info') {
        let toastContainer = document.getElementById('toastContainer');
        if (!toastContainer) {
            toastContainer = document.createElement('div');
            toastContainer.id = 'toastContainer';
            toastContainer.style.cssText = `
                position: fixed;
                top: 20px;
                right: 20px;
                z-index: 9999;
            `;
            document.body.appendChild(toastContainer);
        }

        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.style.cssText = `
            background-color: ${type === 'success' ? '#44c0b6' : type === 'error' ? '#e64a2e' : type === 'warning' ? '#ff9800' : '#2e5c89'};
            color: white;
            padding: 12px 20px;
            margin-bottom: 10px;
            border-radius: 5px;
            display: flex;
            align-items: center;
            animation: slideIn 0.5s, fadeOut 0.5s 3.5s forwards;
        `;
        
        const icons = {
            success: 'fa-check-circle',
            error: 'fa-exclamation-circle',
            warning: 'fa-exclamation-triangle',
            info: 'fa-info-circle'
        };
        
        toast.innerHTML = `
            <i class="fas ${icons[type] || 'fa-info-circle'}" style="margin-right: 10px;"></i>
            <span>${message}</span>
        `;
        
        toastContainer.appendChild(toast);
        
        setTimeout(() => toast.classList.add('show'), 10);
        
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => {
                if (toast.parentNode === toastContainer) {
                    toastContainer.removeChild(toast);
                }
            }, 500);
        }, 4000);
    }

    if (!document.querySelector('#toastStyles')) {
        const style = document.createElement('style');
        style.id = 'toastStyles';
        style.textContent = `
            @keyframes slideIn {
                from { opacity: 0; transform: translateX(100%); }
                to { opacity: 1; transform: translateX(0); }
            }
            @keyframes fadeOut {
                to { opacity: 0; transform: translateX(100%); }
            }
        `;
        document.head.appendChild(style);
    }

    // ---------------------------------------------------------------------
    // Trips
    // ---------------------------------------------------------------------
    // Starting-point wording for each trip's 7 policy sections, transcribed
    // from AMSA's real paper consent form template. Pre-filled into the Add
    // Trip modal so the admin isn't typing from scratch every time; editable
    // per trip from there. Kept in sync by hand with the identically-named
    // DEFAULT_* constants in functions/index.js (used there only as a
    // fallback for legacy trip docs that predate these fields).
    const DEFAULT_TERMS_TEXT = "No alcohol or hubbly (hookah) is allowed.\n" +
        "No participant should walk alone.\n" +
        "If a participant chooses to go somewhere, they must tell a staff member or fellow participant where they are going.\n" +
        "Participants must keep their phone on at all times during the trip.\n" +
        "When it is time to leave a venue, staff will look for a missing participant for a maximum of 30 minutes. " +
        "If the participant cannot be found within that time, they will need to make their own way back.\n" +
        "Voluntary Participation & Risk Acknowledgment: I understand that attendance on this trip is voluntary. I accept " +
        "that participation in any excursion involves inherent risks, including but not limited to travel accidents, " +
        "injury, illness, or loss of property, and I voluntarily accept these risks on behalf of the participant named " +
        "on this form.";
    const DEFAULT_PAYMENTS_REFUNDS_TEXT = "No refunds will be issued to a participant who decides not to attend the " +
        "trip, regardless of the circumstances. All payments made are non-refundable. If a specific date was agreed for " +
        "a deposit or instalment and the participant fails to honour that date, the amount already paid will be " +
        "retained as a deposit. Should the participant choose to continue paying after the due date has passed, any " +
        "further payment will restart from R0 (for example, if the agreed deposit was R1000 and R500 had been paid by " +
        "the due date, a late continuation restarts the payment count at R0). The only instance in which a refund will " +
        "be provided is if the trip itself is cancelled by AMSA; otherwise, no refunds will be given.";
    const DEFAULT_INDEMNITY_TEXT = "I hereby indemnify and hold harmless AMSA Academy, its staff, management, and " +
        "representatives from any claims, damages, or legal action arising from injury, death, loss, or damage " +
        "suffered by the participant during this trip, except where such loss is caused by the gross negligence or " +
        "wilful misconduct of AMSA Academy.";
    const DEFAULT_MEDICAL_EMERGENCY_CONSENT_TEXT = "In the event of illness or injury, I authorise AMSA Academy staff " +
        "to obtain necessary medical treatment for the participant. I accept full responsibility for all medical costs " +
        "incurred, and I will disclose any medical conditions, allergies, or medication requirements to AMSA in writing " +
        "before the trip departs.";
    const DEFAULT_TRANSPORT_SUPERVISION_TEXT = "I understand that transport will be provided by AMSA or its appointed " +
        "service providers. While AMSA will take reasonable precautions for participant safety and supervision, I " +
        "accept that AMSA cannot guarantee that accidents or incidents will not occur during travel or at the venue.";
    const DEFAULT_LEARNER_CONDUCT_TEXT = "The participant will abide by all instructions given by AMSA staff and venue " +
        "officials. I understand that if the participant engages in misconduct, unsafe behaviour, or illegal activity, " +
        "AMSA reserves the right to send the participant home at my expense, and AMSA is not liable for incidents " +
        "resulting from a participant's failure to follow instructions.";
    const DEFAULT_PERSONAL_PROPERTY_TEXT = "AMSA Academy will not be held responsible for any loss, theft, or damage to " +
        "personal belongings, including cell phones, money, or clothing, during this trip.";

    const tripsTableBody = document.getElementById('tripsTableBody');
    const tripSubmissionsTableBody = document.getElementById('tripSubmissionsTableBody');
    const tripFilter = document.getElementById('tripFilter');
    const tripSubmissionSearchInput = document.getElementById('tripSubmissionSearchInput');
    const addTripBtn = document.getElementById('addTripBtn');
    const tripModal = document.getElementById('tripModal');
    const tripModalTitle = document.getElementById('tripModalTitle');
    const closeTripModalBtn = document.getElementById('closeTripModal');
    const cancelTripBtn = document.getElementById('cancelTripBtn');
    const saveTripBtn = document.getElementById('saveTripBtn');
    const tripNameInput = document.getElementById('tripName');
    const tripAudienceTypeInput = document.getElementById('tripAudienceType');
    const tripDescriptionInput = document.getElementById('tripDescription');
    const tripDateInput = document.getElementById('tripDate');
    const tripLocationInput = document.getElementById('tripLocation');
    const tripEventTypeInput = document.getElementById('tripEventType');
    const tripOrganizerNameInput = document.getElementById('tripOrganizerName');
    const tripIndividualsInChargeInput = document.getElementById('tripIndividualsInCharge');
    const tripDepartureAtInput = document.getElementById('tripDepartureAt');
    const tripReturnAtInput = document.getElementById('tripReturnAt');
    const tripTransportModeInput = document.getElementById('tripTransportMode');
    const tripTermsConditionsTextInput = document.getElementById('tripTermsConditionsText');
    const tripPaymentsRefundsTextInput = document.getElementById('tripPaymentsRefundsText');
    const tripIndemnityTextInput = document.getElementById('tripIndemnityText');
    const tripMedicalEmergencyConsentTextInput = document.getElementById('tripMedicalEmergencyConsentText');
    const tripTransportSupervisionTextInput = document.getElementById('tripTransportSupervisionText');
    const tripLearnerConductTextInput = document.getElementById('tripLearnerConductText');
    const tripPersonalPropertyTextInput = document.getElementById('tripPersonalPropertyText');
    const tripActiveInput = document.getElementById('tripActive');

    let trips = [];
    let tripSubmissions = [];
    let editingTripId = null;

    if (addTripBtn) addTripBtn.addEventListener('click', () => openTripModal(null));
    if (closeTripModalBtn) closeTripModalBtn.addEventListener('click', closeTripModal);
    if (cancelTripBtn) cancelTripBtn.addEventListener('click', closeTripModal);
    if (tripModal) {
        tripModal.addEventListener('click', (e) => {
            if (e.target === tripModal) closeTripModal();
        });
    }
    if (saveTripBtn) saveTripBtn.addEventListener('click', saveTrip);
    if (tripFilter) tripFilter.addEventListener('change', renderTripSubmissions);
    if (tripSubmissionSearchInput) tripSubmissionSearchInput.addEventListener('input', renderTripSubmissions);

    function openTripModal(trip) {
        editingTripId = trip ? trip.id : null;
        tripModalTitle.textContent = trip ? 'Edit Trip' : 'Add Trip';
        tripNameInput.value = trip ? (trip.name || '') : '';
        // Legacy trip docs (created before audienceType existed) behave as
        // "alumni" today (see functions/index.js submitTripForm) -- default
        // the control to match so editing one doesn't silently change its
        // live behavior until the admin explicitly picks a value.
        tripAudienceTypeInput.value = trip ? (trip.audienceType === 'student' ? 'student' : 'alumni') : 'student';
        tripDescriptionInput.value = trip ? (trip.description || '') : '';
        tripDateInput.value = trip ? (trip.tripDate || '') : '';
        tripLocationInput.value = trip ? (trip.location || '') : '';
        tripEventTypeInput.value = trip ? (trip.eventType || '') : '';
        tripOrganizerNameInput.value = trip ? (trip.organizerName || '') : '';
        tripIndividualsInChargeInput.value = trip ? (trip.individualsInCharge || '') : '';
        tripDepartureAtInput.value = trip ? (trip.departureAt || '') : '';
        tripReturnAtInput.value = trip ? (trip.returnAt || '') : '';
        tripTransportModeInput.value = trip ? (trip.transportMode || '') : '';
        tripTermsConditionsTextInput.value = trip ? (trip.termsConditionsText || DEFAULT_TERMS_TEXT) : DEFAULT_TERMS_TEXT;
        tripPaymentsRefundsTextInput.value = trip ?
            (trip.paymentsRefundsText || DEFAULT_PAYMENTS_REFUNDS_TEXT) : DEFAULT_PAYMENTS_REFUNDS_TEXT;
        tripIndemnityTextInput.value = trip ? (trip.indemnityText || DEFAULT_INDEMNITY_TEXT) : DEFAULT_INDEMNITY_TEXT;
        tripMedicalEmergencyConsentTextInput.value = trip ?
            (trip.medicalEmergencyConsentText || DEFAULT_MEDICAL_EMERGENCY_CONSENT_TEXT) : DEFAULT_MEDICAL_EMERGENCY_CONSENT_TEXT;
        tripTransportSupervisionTextInput.value = trip ?
            (trip.transportSupervisionText || DEFAULT_TRANSPORT_SUPERVISION_TEXT) : DEFAULT_TRANSPORT_SUPERVISION_TEXT;
        tripLearnerConductTextInput.value = trip ?
            (trip.learnerConductText || DEFAULT_LEARNER_CONDUCT_TEXT) : DEFAULT_LEARNER_CONDUCT_TEXT;
        tripPersonalPropertyTextInput.value = trip ?
            (trip.personalPropertyText || DEFAULT_PERSONAL_PROPERTY_TEXT) : DEFAULT_PERSONAL_PROPERTY_TEXT;
        tripActiveInput.checked = trip ? trip.active !== false : true;
        tripModal.style.display = 'flex';
    }

    function closeTripModal() {
        tripModal.style.display = 'none';
        editingTripId = null;
    }

    async function saveTrip() {
        const name = tripNameInput.value.trim();
        const tripDateValue = tripDateInput.value;
        const location = tripLocationInput.value.trim();
        const eventType = tripEventTypeInput.value.trim();
        const organizerName = tripOrganizerNameInput.value.trim();
        const individualsInCharge = tripIndividualsInChargeInput.value.trim();
        const departureAt = tripDepartureAtInput.value;
        const returnAt = tripReturnAtInput.value;
        const transportMode = tripTransportModeInput.value.trim();
        if (!name || !tripDateValue || !location || !eventType || !organizerName ||
            !individualsInCharge || !departureAt || !returnAt || !transportMode) {
            showToast('Trip name, date, and all logistics fields are required', 'error');
            return;
        }

        const { collection, addDoc, doc, updateDoc, serverTimestamp } = window.firebase;
        const tripData = {
            name,
            audienceType: tripAudienceTypeInput.value === 'student' ? 'student' : 'alumni',
            description: tripDescriptionInput.value.trim(),
            tripDate: tripDateValue,
            location, eventType, organizerName, individualsInCharge, departureAt, returnAt, transportMode,
            termsConditionsText: tripTermsConditionsTextInput.value.trim() || DEFAULT_TERMS_TEXT,
            paymentsRefundsText: tripPaymentsRefundsTextInput.value.trim() || DEFAULT_PAYMENTS_REFUNDS_TEXT,
            indemnityText: tripIndemnityTextInput.value.trim() || DEFAULT_INDEMNITY_TEXT,
            medicalEmergencyConsentText: tripMedicalEmergencyConsentTextInput.value.trim() || DEFAULT_MEDICAL_EMERGENCY_CONSENT_TEXT,
            transportSupervisionText: tripTransportSupervisionTextInput.value.trim() || DEFAULT_TRANSPORT_SUPERVISION_TEXT,
            learnerConductText: tripLearnerConductTextInput.value.trim() || DEFAULT_LEARNER_CONDUCT_TEXT,
            personalPropertyText: tripPersonalPropertyTextInput.value.trim() || DEFAULT_PERSONAL_PROPERTY_TEXT,
            active: tripActiveInput.checked,
            updatedAt: serverTimestamp()
        };

        saveTripBtn.disabled = true;
        try {
            if (editingTripId) {
                await updateDoc(doc(window.firebase.db, 'trips', editingTripId), tripData);
                showToast('Trip updated', 'success');
            } else {
                tripData.createdAt = serverTimestamp();
                tripData.createdBy = window.firebase.auth.currentUser ? window.firebase.auth.currentUser.uid : null;
                await addDoc(collection(window.firebase.db, 'trips'), tripData);
                showToast('Trip added', 'success');
            }
            closeTripModal();
        } catch (error) {
            console.error('Error saving trip:', error);
            showToast('Failed to save trip: ' + error.message, 'error');
        } finally {
            saveTripBtn.disabled = false;
        }
    }

    function renderTrips() {
        if (!tripsTableBody) return;
        tripsTableBody.innerHTML = '';

        if (tripFilter) {
            const currentValue = tripFilter.value;
            tripFilter.innerHTML = '<option value="all">All Trips</option>';
            trips.forEach(trip => {
                const opt = document.createElement('option');
                opt.value = trip.id;
                opt.textContent = trip.name;
                tripFilter.appendChild(opt);
            });
            tripFilter.value = (currentValue && trips.some(t => t.id === currentValue)) ? currentValue : 'all';
        }

        if (trips.length === 0) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 5;
            td.className = 'no-data';
            td.textContent = 'No trips created yet.';
            tr.appendChild(td);
            tripsTableBody.appendChild(tr);
            return;
        }

        trips.forEach(trip => {
            const row = document.createElement('tr');

            const tdName = document.createElement('td');
            tdName.textContent = trip.name || '';
            row.appendChild(tdName);

            const tdDate = document.createElement('td');
            tdDate.textContent = trip.tripDate || 'N/A';
            row.appendChild(tdDate);

            const tdAudience = document.createElement('td');
            const audienceSpan = document.createElement('span');
            const isStudentTrip = trip.audienceType === 'student';
            audienceSpan.className = `status-badge ${isStudentTrip ? 'status-under-review' : 'status-approved'}`;
            audienceSpan.textContent = isStudentTrip ? 'Student' : 'Alumni';
            tdAudience.appendChild(audienceSpan);
            row.appendChild(tdAudience);

            const tdActive = document.createElement('td');
            const span = document.createElement('span');
            span.className = `status-badge ${trip.active ? 'status-approved' : 'status-rejected'}`;
            span.textContent = trip.active ? 'Active' : 'Inactive';
            tdActive.appendChild(span);
            row.appendChild(tdActive);

            const tdActions = document.createElement('td');
            const editBtn = document.createElement('button');
            editBtn.className = 'btn btn-outline edit-trip-btn';
            editBtn.dataset.id = trip.id;
            const icon = document.createElement('i');
            icon.className = 'fas fa-edit';
            editBtn.appendChild(icon);
            editBtn.appendChild(document.createTextNode(' Edit'));
            tdActions.appendChild(editBtn);
            row.appendChild(tdActions);

            tripsTableBody.appendChild(row);
        });

        // Full rebuild above means old buttons (and their listeners) were just
        // discarded with the tbody, so re-attaching here can't stack duplicates.
        tripsTableBody.querySelectorAll('.edit-trip-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const trip = trips.find(t => t.id === btn.dataset.id);
                if (trip) openTripModal(trip);
            });
        });
    }

    function renderTripSubmissions() {
        if (!tripSubmissionsTableBody) return;
        tripSubmissionsTableBody.innerHTML = '';

        const filterValue = tripFilter ? tripFilter.value : 'all';
        const searchValue = tripSubmissionSearchInput ? tripSubmissionSearchInput.value.toLowerCase().trim() : '';

        const filtered = tripSubmissions.filter(sub => {
            const tripMatch = filterValue === 'all' || sub.tripId === filterValue;
            if (!tripMatch) return false;
            if (!searchValue) return true;

            const isStudentSub = sub.audienceType === 'student';
            const haystack = [
                sub.participantName || sub.fullName,
                sub.tripName,
                isStudentSub ? sub.parentGuardianName : null,
                isStudentSub ? sub.parentGuardianEmail : sub.email,
                isStudentSub ? sub.parentGuardianHomePhone : sub.phone,
                sub.emergencyContactName,
                sub.emergencyContactPhone
            ].filter(Boolean).join(' ').toLowerCase();
            return haystack.includes(searchValue);
        });

        if (filtered.length === 0) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 7;
            td.className = 'no-data';
            td.textContent = tripSubmissions.length === 0 ? 'No trip sign-ups yet.' : 'No sign-ups match your search.';
            tr.appendChild(td);
            tripSubmissionsTableBody.appendChild(tr);
            return;
        }

        filtered.forEach(sub => {
            const row = document.createElement('tr');
            const isStudentSub = sub.audienceType === 'student';

            const tdName = document.createElement('td');
            tdName.textContent = sub.participantName || sub.fullName || '';
            row.appendChild(tdName);

            const tdTrip = document.createElement('td');
            tdTrip.textContent = sub.tripName || '';
            row.appendChild(tdTrip);

            const tdType = document.createElement('td');
            tdType.textContent = isStudentSub ? 'Student' : 'Alumni';
            row.appendChild(tdType);

            const tdContact = document.createElement('td');
            tdContact.textContent = isStudentSub ?
                `${sub.parentGuardianName || ''} — ${sub.parentGuardianEmail || ''} / ${sub.parentGuardianHomePhone || ''}` :
                `${sub.email || ''} / ${sub.phone || ''}`;
            row.appendChild(tdContact);

            const tdEmergency = document.createElement('td');
            tdEmergency.textContent = `${sub.emergencyContactName || ''} (${sub.emergencyContactPhone || ''})`;
            row.appendChild(tdEmergency);

            const tdSigned = document.createElement('td');
            tdSigned.textContent = formatDate(sub.signedAt);
            row.appendChild(tdSigned);

            const tdActions = document.createElement('td');
            const actionGroup = document.createElement('div');
            actionGroup.className = 'row-actions';

            const downloadBtn = document.createElement('button');
            downloadBtn.className = 'btn btn-outline btn-icon download-trip-pdf-btn';
            downloadBtn.title = 'Download PDF';
            downloadBtn.setAttribute('aria-label', 'Download PDF');
            downloadBtn.dataset.id = sub.id;
            const downloadIcon = document.createElement('i');
            downloadIcon.className = 'fas fa-download';
            downloadBtn.appendChild(downloadIcon);
            actionGroup.appendChild(downloadBtn);

            const deleteBtn = document.createElement('button');
            deleteBtn.className = 'btn btn-danger btn-icon delete-trip-submission-btn';
            deleteBtn.title = 'Delete submission';
            deleteBtn.setAttribute('aria-label', 'Delete submission');
            deleteBtn.dataset.id = sub.id;
            deleteBtn.dataset.name = sub.participantName || sub.fullName || 'this submission';
            const deleteIcon = document.createElement('i');
            deleteIcon.className = 'fas fa-trash';
            deleteBtn.appendChild(deleteIcon);
            actionGroup.appendChild(deleteBtn);

            tdActions.appendChild(actionGroup);
            row.appendChild(tdActions);

            tripSubmissionsTableBody.appendChild(row);
        });

        tripSubmissionsTableBody.querySelectorAll('.download-trip-pdf-btn').forEach(btn => {
            btn.addEventListener('click', () => downloadTripPdf(btn));
        });
        tripSubmissionsTableBody.querySelectorAll('.delete-trip-submission-btn').forEach(btn => {
            btn.addEventListener('click', () => deleteTripSubmissionRow(btn));
        });
    }

    async function downloadTripPdf(button) {
        const submissionId = button.dataset.id;
        const originalHtml = button.innerHTML;
        button.disabled = true;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';

        try {
            const { httpsCallable, functions } = window.firebase;
            const getUrl = httpsCallable(functions, 'getTripPdfUrl');
            const result = await getUrl({ submissionId });
            window.open(result.data.url, '_blank');
        } catch (error) {
            console.error('Error downloading trip PDF:', error);
            showToast('Failed to get PDF download link: ' + (error.message || 'Unknown error'), 'error');
        } finally {
            button.disabled = false;
            button.innerHTML = originalHtml;
        }
    }

    async function deleteTripSubmissionRow(button) {
        const submissionId = button.dataset.id;
        const name = button.dataset.name;
        if (!confirm(`Delete ${name}'s signed consent form? This also clears their record so they can submit again, and removes the PDF. This cannot be undone.`)) {
            return;
        }

        const originalHtml = button.innerHTML;
        button.disabled = true;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';

        try {
            const { httpsCallable, functions } = window.firebase;
            const deleteSubmission = httpsCallable(functions, 'deleteTripSubmission');
            await deleteSubmission({ submissionId });
            showToast('Submission deleted', 'success');
        } catch (error) {
            console.error('Error deleting trip submission:', error);
            showToast('Failed to delete submission: ' + (error.message || 'Unknown error'), 'error');
            button.disabled = false;
            button.innerHTML = originalHtml;
        }
    }

    function setupTripListeners() {
        if (window.tripsListener || window.tripSubmissionsListener) return;

        const { collection, query, orderBy, onSnapshot } = window.firebase;

        const tripsQuery = query(collection(window.firebase.db, 'trips'), orderBy('createdAt', 'desc'));
        window.tripsListener = onSnapshot(tripsQuery, (snapshot) => {
            trips = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
            renderTrips();
            renderTripSubmissions();
        }, (error) => {
            console.error('Trips listener error:', error);
        });

        const submissionsQuery = query(collection(window.firebase.db, 'tripSubmissions'), orderBy('signedAt', 'desc'));
        window.tripSubmissionsListener = onSnapshot(submissionsQuery, (snapshot) => {
            tripSubmissions = snapshot.docs.map(d => ({
                id: d.id,
                ...d.data(),
                signedAt: safeConvertToDate(d.data().signedAt)
            }));
            renderTripSubmissions();
        }, (error) => {
            console.error('Trip submissions listener error:', error);
        });
    }
});
