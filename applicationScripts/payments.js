import { elements } from './constants.js';
import { showToast } from './utilities.js';
import { showSection, updateButtonState } from './ui.js';
import { clampSubjectCount, subjectTotalCents, planTotalCents, waivedKeySet, monthlyInstalmentCents, registrationBreakdownCents, upfrontSavingCents, formatRands, scheduleFor, monthLabelToKey, describeSchedule, suggestedFirstMonthCents, FLEXIBLE_MINIMUM_CENTS, flexibleMonthBounds, checkFlexibleAmount, checkFlexibleCents, parseRandsToCents, paidTuitionCents, overdueMonths, formatDueDate, FEES_CENTS } from './feeRules.js';

// Prices come from feeRules.js, the browser's only fee table (the server
// re-checks every amount in verifyPaystackPayment).

const paymentState = {
    isProcessing: false,
    currentPayment: null,
    retryCount: 0,
    maxRetries: 3
};

// Calculate subject fees based on count and payment plan
export function calculateSubjectFees(subjectCount, paymentPlan) {
    const amount = subjectTotalCents(subjectCount, paymentPlan);
    return {
        amount,
        displayAmount: (amount / 100).toFixed(2),
        subjectCount: clampSubjectCount(subjectCount),
        paymentPlan: paymentPlan
    };
}

// Calculate monthly amount for installment plans
export function calculateMonthlyAmount(subjectCount, paymentPlan) {
    const total = calculateSubjectFees(subjectCount, paymentPlan);
    const monthly = monthlyInstalmentCents(subjectCount, paymentPlan);
    return {
        monthlyAmount: monthly,
        monthlyDisplayAmount: (monthly / 100).toFixed(2),
        totalAmount: total.amount,
        totalDisplayAmount: total.displayAmount
    };
}

// Update fee display in subject fee modal
function updateFeeDisplay(applicationData) {
    const subjectCount = applicationData.selectedSubjects?.length || 0;
    const paymentPlanSelect = document.getElementById('paymentPlanSelect');
    const paymentPlan = paymentPlanSelect?.value || 'upfront';
    
    const feeCalculation = calculateSubjectFees(subjectCount, paymentPlan);
    
    // Update display elements
    const subjectCountElement = document.getElementById('subjectCount');
    const selectedPlanElement = document.getElementById('selectedPlan');
    const totalAmountElement = document.getElementById('totalAmount');
    
    if (subjectCountElement) subjectCountElement.textContent = subjectCount;
    if (selectedPlanElement) selectedPlanElement.textContent = paymentPlan.charAt(0).toUpperCase() + paymentPlan.slice(1).replace('Months', ' Months');
    if (totalAmountElement) totalAmountElement.textContent = `R${feeCalculation.displayAmount}`;
}

function showPaymentLoading(show) {
    const loading = document.getElementById('paymentLoading');
    if (loading) {
        loading.style.display = show ? 'flex' : 'none';
    }
}

// What the application form's submit button shows once a registration-fee
// popup has ended (BUG-24). 'cancelled' / 'failed': nothing was charged, so the
// learner may try again. 'needs_support': they may have been charged; paying
// again could charge twice. 'paid': the dashboard is loading.
export function settleSubmitButton(button, outcome) {
    if (!button) return;
    if (outcome === 'cancelled' || outcome === 'failed') {
        updateButtonState(button, false);
    } else if (outcome === 'needs_support') {
        button.disabled = true;
        button.textContent = 'Payment needs checking: do not pay again, contact support';
    } else if (outcome === 'paid') {
        button.disabled = true;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Loading your dashboard...';
    }
}

// Enhanced payment initiation with better error handling.
// Returns true when the Paystack popup opened. options.onSettled(outcome) is
// then called exactly once when the payment ends: 'cancelled' (popup closed
// without paying), 'paid', 'failed' (server-confirmed, nothing applied, safe to
// retry) or 'needs_support' (charged but not applied, or the server couldn't
// be reached: must not pay again).
export async function initiatePaystackPayment(applicationData, paymentType = 'application', options = {}) {
    let settled = false;
    let callbackFired = false;
    const settle = (outcome) => {
        if (settled) return;
        settled = true;
        if (typeof options.onSettled === 'function') options.onSettled(outcome);
    };

    if (paymentState.isProcessing) {
        showToast('Payment is already being processed. Please wait.', 'warning');
        return false;
    }

    if (paymentType === 'application') {
        const appRef = window.firebaseDoc(window.firebaseDb, 'applications', applicationData.id);
        const freshDoc = await window.firebaseGetDoc(appRef);
        if (freshDoc.exists() && freshDoc.data().paymentStatus === 'application_paid') {
            showToast('Application fee already paid. Loading your dashboard...', 'info');
            if (window.loadDashboardData) window.loadDashboardData(applicationData.id, true);
            return false;
        }
    }

    try {
        paymentState.isProcessing = true;
        paymentState.currentPayment = { applicationData, paymentType };
        
        showPaymentLoading(true);
        console.log('Starting Paystack payment for:', paymentType, applicationData.id);

        // Validate required fields
        if (!applicationData.email) {
            throw new Error('Student email is required for payment');
        }

        if (paymentType === 'subjects' && !applicationData.selectedSubjects?.length) {
            throw new Error('No subjects selected for payment');
        }

        // Paystack LIVE public key
        const publicKey = 'pk_live_fc691ef3afbc4a51b790b602bbe80bb2510d49e4';

        // Calculate payment amount based on payment type
        let amount, itemName, metadata;
        
        if (paymentType === 'application') {
            // Registration fee (compulsory): new learners also pay for their
            // AMSA app student card. The server decides what is due.
            const fee = registrationBreakdownCents(applicationData);
            amount = fee.total;
            itemName = 'Alusani Academy Registration Fee';
            metadata = {
                application_id: applicationData.id,
                payment_type: 'application_fee',
                custom_fields: [
                    {
                        display_name: "Fee Breakdown",
                        variable_name: "fee_breakdown",
                        value: fee.type === 'returning'
                            ? `Returning learner registration ${formatRands(fee.registration)} (has a student card)`
                            : `Registration ${formatRands(fee.registration)} + Student card (AMSA app) ${formatRands(fee.studentCard)}`
                    },
                    {
                        display_name: "First Name",
                        variable_name: "first_name",
                        value: applicationData.firstName || 'Test'
                    },
                    {
                        display_name: "Last Name",
                        variable_name: "last_name", 
                        value: applicationData.lastName || 'User'
                    },
                    {
                        display_name: "Application ID",
                        variable_name: "application_id",
                        value: applicationData.id
                    }
                ]
            };
        } else {
            // Subject fees with payment plan
            const subjectCount = applicationData.selectedSubjects?.length || 0;
            const paymentPlan = applicationData.paymentPlan || 'upfront';
            
            if (subjectCount === 0) {
                throw new Error('No subjects selected');
            }
            
            const feeCalculation = calculateSubjectFees(subjectCount, paymentPlan);
            amount = feeCalculation.amount;
            itemName = `Alusani Academy Subject Fees (${subjectCount} ${subjectCount === 1 ? 'subject' : 'subjects'}, ${paymentPlan} plan)`;
            
            metadata = {
                application_id: applicationData.id,
                payment_type: 'subject_fees',
                subject_count: subjectCount,
                payment_plan: paymentPlan,
                total_amount: feeCalculation.displayAmount,
                custom_fields: [
                    {
                        display_name: "First Name",
                        variable_name: "first_name",
                        value: applicationData.firstName || 'Test'
                    },
                    {
                        display_name: "Last Name",
                        variable_name: "last_name", 
                        value: applicationData.lastName || 'User'
                    },
                    {
                        display_name: "Subjects Count",
                        variable_name: "subject_count",
                        value: subjectCount.toString()
                    },
                    {
                        display_name: "Payment Plan",
                        variable_name: "payment_plan",
                        value: paymentPlan
                    }
                ]
            };
        }

        // Payment data for Paystack
        const paymentData = {
            key: publicKey,
            email: applicationData.email,
            amount: amount,
            currency: 'ZAR',
            ref: `${paymentType.toUpperCase()}_${applicationData.id}_${Date.now()}`,
            metadata: metadata,
            callback: function(response) {
                console.log('Paystack callback received:', response);
                callbackFired = true;
                handlePaystackCallback(response, applicationData, paymentType).then(settle);
            },
            onClose: function() {
                console.log('Paystack modal closed');
                // Paystack can close the popup after its callback: the payment
                // is then being verified, not cancelled.
                if (callbackFired) return;
                settle('cancelled');
                paymentState.isProcessing = false;
                showPaymentLoading(false);
                if (paymentType === 'application') {
                    showToast('Application fee payment cancelled. Application cannot be submitted without payment.', 'warning');
                } else {
                    showToast('Subject fee payment cancelled. You can pay later.', 'info');
                }
            }
        };

        console.log('Paystack Payment Data:', paymentData);

        // Validate payment data
        validatePaymentData(paymentData);

        // Check if Paystack is loaded
        if (typeof PaystackPop === 'undefined') {
            throw new Error('Paystack SDK not loaded. Please check the script tag.');
        }

        // Initialize Paystack payment
        const handler = PaystackPop.setup(paymentData);
        handler.openIframe();

        return true;

    } catch (error) {
        console.error('Paystack payment error:', error);
        paymentState.isProcessing = false;
        showPaymentLoading(false);
        
        // Retry logic for network errors
        if (error.message.includes('network') && paymentState.retryCount < paymentState.maxRetries) {
            paymentState.retryCount++;
            showToast(`Payment setup failed. Retrying... (${paymentState.retryCount}/${paymentState.maxRetries})`, 'warning');
            setTimeout(() => initiatePaystackPayment(applicationData, paymentType, { ...options, isRetry: true }), 2000);
            return true;
        }
        // A retry's false return reaches no caller: report it here instead.
        if (options.isRetry) settle('failed');
        
        showToast(error.message || 'Payment setup failed. Please try again.', 'error');
        return false;
    }
}

// Validate payment data before sending to Paystack
function validatePaymentData(paymentData) {
    const required = ['key', 'email', 'amount', 'currency', 'ref'];
    const missing = required.filter(field => !paymentData[field]);
    
    if (missing.length > 0) {
        throw new Error(`Missing required fields: ${missing.join(', ')}`);
    }
    
    if (paymentData.amount <= 0) {
        throw new Error('Invalid payment amount');
    }
    
    if (!isValidEmail(paymentData.email)) {
        throw new Error('Invalid email address');
    }
    
    return true;
}

function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// Enhanced callback handler with verification
async function handlePaystackCallback(response, applicationData, paymentType) {
    // Resolves to how the payment ended (see initiatePaystackPayment's onSettled).
    try {
        console.log('Paystack Payment Response:', response);

        if (!response || typeof response !== 'object' || !response.reference) {
            showToast('Invalid payment response. Please contact support.', 'error');
            paymentState.isProcessing = false;
            showPaymentLoading(false);
            return 'needs_support';
        }

        // Verify payment was successful
        const verifyResult = await verifyPaystackPayment(response.reference);
        const paymentVerified = verifyResult.success === true;

        if (response.status === 'success' && paymentVerified) {
            if (paymentType === 'application') {
                // Application fee paid
                showToast('Application fee paid successfully! Finalizing...', 'success');
                
                // verifyPaystackPayment has already set paymentStatus 'application_paid' and
                // status 'submitted' server-side (students can't write those fields).

                // Show dashboard (using existing logic)
                setTimeout(() => {
                    // Try to use the exported function if available via window or import
                    if (typeof showDashboardSection === 'function') {
                        showDashboardSection(applicationData);
                    } else if (window.loadDashboardData) {
                         // Fallback: manually show section and load data
                         document.getElementById('dashboardSection').style.display = 'block';
                         document.getElementById('applicationSection').style.display = 'none';
                         window.loadDashboardData(applicationData.id, true);
                    }
                }, 2000);
                
            } else if (paymentType === 'reregistration') {
                // verifyPaystackPayment has set status back to 'approved'.
                showToast('Welcome back! You are re-registered. Your tuition months are on your dashboard.', 'success');
                setTimeout(() => {
                    if (window.loadDashboardData) window.loadDashboardData(applicationData.id);
                }, 2000);
            } else {
                // verifyPaystackPayment has already marked the student fully paid server-side.
                showToast('Subject fees paid successfully! Your enrollment is complete.', 'success');
                setTimeout(() => {
                    if (window.loadDashboardData) window.loadDashboardData(applicationData.id);
                }, 2000);
            }
            
            paymentState.isProcessing = false;
            paymentState.retryCount = 0;
            return 'paid';
        } else if (verifyResult.rejected) {
            showPaymentNeedsSupport(response.reference, verifyResult.message);
            paymentState.isProcessing = false;
            return 'needs_support';
        } else if (verifyResult.verificationErrored) {
            // Paystack's callback reported success, but we couldn't reach our server to confirm it
            // even after retries — don't invite a blind retry, the card may already be charged.
            showToast(
                `We couldn't confirm your payment due to a connection issue. If you were charged, ` +
                `please do NOT pay again — contact support with reference "${response.reference}" ` +
                `and we'll verify and credit it manually.`,
                'error'
            );
            paymentState.isProcessing = false;
            return 'needs_support';
        } else {
            // Server-confirmed non-success — safe to let the student retry.
            showToast('Payment verification failed. Please try again.', 'error');
            paymentState.isProcessing = false;
            return 'failed';
        }
    } catch (error) {
        console.error('Error handling Paystack callback:', error);
        showToast('Payment processing error. Please contact support if you were charged.', 'error');
        paymentState.isProcessing = false;

        // Fallback redirect
        setTimeout(() => {
            window.location.href = '/applications.html';
        }, 3000);
        return 'needs_support';
    } finally {
        showPaymentLoading(false);
    }
}

// The student WAS charged, but verifyPaystackPayment couldn't apply the payment automatically
// (e.g. the amount didn't match the fee, or the month was already paid). It has been logged for
// an admin to credit or refund — the one thing the student must not do is pay again.
function showPaymentNeedsSupport(reference, reason) {
    showToast(
        `Your payment was received, but we couldn't apply it to your account automatically: ` +
        `${reason || 'it needs to be checked by our team.'} Please do NOT pay again — contact support ` +
        `with reference "${reference}" and we'll credit or refund it.`,
        'error'
    );
}

// Retries a few times before giving up — a transient network/cold-start blip here must not be
// reported to the student as "payment failed" when Paystack may have already charged their card.
async function verifyPaystackPayment(reference) {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const verifyFn = window.firebaseCallable(window.firebaseFunctions, 'verifyPaystackPayment');
            const result = await verifyFn({ reference });
            return result.data; // { success, allPaid, cached, message } — server-confirmed outcome, trustworthy either way
        } catch (error) {
            console.error(`Payment verification attempt ${attempt}/${maxAttempts} failed:`, error);
            if (attempt < maxAttempts) {
                await new Promise(resolve => setTimeout(resolve, 1500 * attempt));
            }
        }
    }
    // Every attempt failed to even reach our server — we cannot tell whether Paystack's charge
    // succeeded. Distinct from a server-confirmed decline; callers must not treat this as "safe to retry".
    return { success: false, verificationErrored: true };
}

// The R150 re-registration fee for a learner deregistered for non-payment
// (FEES-2027 phase 5b). Same guards as every other payment: one popup at a
// time (the lock is taken before the first await, so a double tap can't open
// two), a fresh status check before Paystack opens, and the server decides
// what the payment does (verifyPaystackPayment, payment_type
// reregistration_fee). Returns true when the Paystack popup opened.
export async function initiateReregistrationPayment(applicationData) {
    if (paymentState.isProcessing) {
        showToast('A payment is already being processed. Please wait.', 'warning');
        return false;
    }
    paymentState.isProcessing = true;
    try {
        const appRef = window.firebaseDoc(window.firebaseDb, 'applications', applicationData.id);
        const freshDoc = await window.firebaseGetDoc(appRef);
        if (!freshDoc.exists() || freshDoc.data().status !== 'deregistered') {
            paymentState.isProcessing = false;
            showToast('You are already re-registered. Loading your dashboard...', 'info');
            if (window.loadDashboardData) window.loadDashboardData(applicationData.id);
            return false;
        }

        const amount = FEES_CENTS.registration.reregistration;
        const paymentData = {
            key: 'pk_live_fc691ef3afbc4a51b790b602bbe80bb2510d49e4',
            email: applicationData.email,
            amount,
            currency: 'ZAR',
            ref: `REREGISTRATION_${applicationData.id}_${Date.now()}`,
            metadata: {
                application_id: applicationData.id,
                payment_type: 'reregistration_fee',
                custom_fields: [
                    { display_name: 'Fee', variable_name: 'fee', value: `Re-registration ${formatRands(amount)}` },
                    { display_name: 'Application ID', variable_name: 'application_id', value: applicationData.id },
                ],
            },
            callback: function(response) {
                handlePaystackCallback(response, applicationData, 'reregistration');
            },
            onClose: function() {
                paymentState.isProcessing = false;
                showPaymentLoading(false);
                showToast('Re-registration payment cancelled. Nothing was charged; you can pay when you are ready.', 'info');
            },
        };
        validatePaymentData(paymentData);
        if (typeof PaystackPop === 'undefined') {
            throw new Error('The payment service did not load. Please check your connection and refresh the page.');
        }
        showPaymentLoading(true);
        PaystackPop.setup(paymentData).openIframe();
        return true;
    } catch (error) {
        console.error('Re-registration payment could not start:', error);
        paymentState.isProcessing = false;
        showPaymentLoading(false);
        showToast('We could not open the payment window. Nothing was charged. Please check your connection and try again.', 'error');
        return false;
    }
}

// Debug function for monthly payments
function debugMonthlyPayment(applicationData, paymentPlan, month) {
    console.log('=== MONTHLY PAYMENT DEBUG ===');
    console.log('Application ID:', applicationData.id);
    console.log('Payment Plan:', paymentPlan);
    console.log('Month:', month);
    console.log('Email:', applicationData.email);
    console.log('Subject Count:', applicationData.selectedSubjects?.length || 0);
    
    const monthlyCalculation = calculateMonthlyAmount(
        applicationData.selectedSubjects?.length || 0, 
        paymentPlan
    );
    console.log('Monthly Amount:', monthlyCalculation.monthlyAmount);
    console.log('=== END DEBUG ===');
}

// Tuition fee payment function with enhanced error handling
// amountCents: the amount the student chose (6-month flexible plan only; the
// 10-month and upfront amounts are fixed). The server re-checks it.
export async function initiateTuitionPayment(applicationData, paymentPlan, month = null, amountCents = null) {
    if (paymentState.isProcessing) {
        showToast('Another payment is being processed. Please wait.', 'warning');
        return false;
    }
    // Claim the lock before the first await, so a double click can't open two popups.
    paymentState.isProcessing = true;

    try {
        if (month) {
            const appRef = window.firebaseDoc(window.firebaseDb, 'applications', applicationData.id);
            const freshDoc = await window.firebaseGetDoc(appRef);
            if (freshDoc.exists() && checkIfMonthIsPaid(freshDoc.data(), month)) {
                showToast(`${month} is already paid.`, 'info');
                paymentState.isProcessing = false;
                if (window.loadDashboardData) window.loadDashboardData(applicationData.id);
                return false;
            }
        }

        showPaymentLoading(true);
        
        console.log('Starting tuition payment for plan:', paymentPlan, 'Month:', month, applicationData.id);

        // Debug the payment data
        debugMonthlyPayment(applicationData, paymentPlan, month);

        // Fresh status check — in-memory applicationData may be stale if admin updated while portal was open
        const freshAppRef = window.firebaseDoc(window.firebaseDb, 'applications', applicationData.id);
        const freshAppSnap = await window.firebaseGetDoc(freshAppRef);
        const freshData = freshAppSnap.exists() ? freshAppSnap.data() : {};
        const currentStatus = freshAppSnap.exists() ? freshData.status : null;
        if (currentStatus !== 'approved') {
            throw new Error('Your application must be approved before you can pay tuition fees.');
        }

        // Paystack TEST credentials
        const publicKey = 'pk_live_fc691ef3afbc4a51b790b602bbe80bb2510d49e4';

        const subjectCount = applicationData.selectedSubjects?.length || 0;
        
        if (subjectCount === 0) {
            throw new Error('No subjects selected');
        }
        
        let monthlyAmount = 0;
        let paymentDescription = '';
        
        if (paymentPlan === 'upfront') {
            const feeCalculation = calculateSubjectFees(subjectCount, paymentPlan);
            monthlyAmount = feeCalculation.amount;
            paymentDescription = 'Full tuition fee upfront payment';
        } else {
            // Which scheduled month this pays: the one chosen, or (plan card)
            // the first unpaid one. November can carry several instalments.
            const current = { ...applicationData, ...freshData };
            const schedule = scheduleFor(current, paymentPlan);
            if (schedule.length === 0) throw new Error(PLAN_UNAVAILABLE_MESSAGE);
            const waived = waivedKeySet(current, schedule);
            const scheduled = month
                ? schedule.find(m => m.key === monthLabelToKey(month))
                : schedule.find(m => !checkIfMonthIsPaid(current, m.label) && !waived.has(m.key));
            if (!scheduled) throw new Error(month
                ? `${month} isn't part of your payment schedule. Please refresh the page.`
                : 'Every month of your plan is already paid.');
            if (waived.has(scheduled.key)) {
                throw new Error(`${scheduled.label} was waived when you re-registered, so there is nothing to pay for it.`);
            }
            if (paymentPlan === 'sixMonths') {
                // Flexible: check the chosen amount against the fresh record
                // (another tab may have paid since this page loaded).
                const bounds = flexibleMonthBounds(current, schedule, scheduled.key);
                const check = checkFlexibleCents(amountCents, bounds);
                if (!check.ok) throw new Error(`${scheduled.label}: ${check.error}`);
                monthlyAmount = check.cents;
            } else {
                const monthlyCalculation = calculateMonthlyAmount(subjectCount, paymentPlan);
                monthlyAmount = monthlyCalculation.monthlyAmount * scheduled.instalments;
            }

            // FIX: Handle month parameter properly
            if (!month) {
                // First payment for installment plan
                paymentDescription = `First month tuition installment (${paymentPlan})`;
            } else {
                // Specific monthly payment
                paymentDescription = `${month} tuition installment (${paymentPlan})`;
            }
        }

        const itemName = `Alusani Academy Tuition Fees - ${paymentDescription}`;
        
        // FIX: Ensure month is properly set for metadata
        const metadata = {
            application_id: applicationData.id,
            payment_type: 'tuition_fees',
            subject_count: subjectCount,
            payment_plan: paymentPlan,
            monthly_amount: (monthlyAmount / 100).toFixed(2),
            payment_month: month || 'first_payment', // Don't use null
            custom_fields: [
                {
                    display_name: "First Name",
                    variable_name: "first_name",
                    value: applicationData.firstName || 'Test'
                },
                {
                    display_name: "Last Name",
                    variable_name: "last_name", 
                    value: applicationData.lastName || 'User'
                },
                {
                    display_name: "Subjects Count",
                    variable_name: "subject_count",
                    value: subjectCount.toString()
                },
                {
                    display_name: "Payment Plan",
                    variable_name: "payment_plan",
                    value: paymentPlan
                },
                {
                    display_name: "Payment Month",
                    variable_name: "payment_month",
                    value: month || 'first_payment' // Don't use null
                }
            ]
        };

        // FIX: Ensure reference includes month properly
        const monthRef = month ? month.replace(/ /g, '_') : 'FIRST';
        const paymentData = {
            key: publicKey,
            email: applicationData.email,
            amount: monthlyAmount,
            currency: 'ZAR',
            ref: `TUITION_${paymentPlan.toUpperCase()}_${monthRef}_${applicationData.id}_${Date.now()}`,
            metadata: metadata,
            callback: function(response) {
                console.log('Tuition payment callback received:', response);
                handleTuitionPaymentCallback(response, applicationData, paymentPlan, monthlyAmount, month);
            },
            onClose: function() {
                console.log('Tuition payment modal closed');
                paymentState.isProcessing = false;
                showPaymentLoading(false);
                showToast('Tuition payment cancelled. You can pay later.', 'info');
                // The button is stuck on "Processing..." at this point — refresh so it resets.
                if (window.loadDashboardData) window.loadDashboardData(applicationData.id);
            }
        };

        console.log('Tuition Payment Data:', paymentData);

        // Validate payment data
        validatePaymentData(paymentData);

        // Check if Paystack is loaded
        if (typeof PaystackPop === 'undefined') {
            throw new Error('Paystack SDK not loaded. Please check the script tag.');
        }

        // Initialize Paystack payment
        const handler = PaystackPop.setup(paymentData);
        handler.openIframe();

        return true;

    } catch (error) {
        console.error('Tuition payment error:', error);
        paymentState.isProcessing = false;
        showPaymentLoading(false);
        
        showToast(error.message || 'Payment setup failed. Please try again.', 'error');
        return false;
    }
}

// Handle tuition payment callback - FIXED VERSION
async function handleTuitionPaymentCallback(response, applicationData, paymentPlan, amount, month) {
    try {
        console.log('Tuition Payment Response:', response);

        if (!response || typeof response !== 'object' || !response.reference) {
            showToast('Invalid payment response. Please contact support.', 'error');
            paymentState.isProcessing = false;
            showPaymentLoading(false);
            return;
        }

        const verifyResult = await verifyPaystackPayment(response.reference);
        const paymentVerified = verifyResult.success === true;

        if (response.status === 'success' && paymentVerified) {
            // verifyPaystackPayment has already recorded everything server-side (plan, the
            // month's payment, fully_paid) in one transaction; students can't write those
            // fields. The dashboard refresh below shows the result.
            if (paymentPlan === 'upfront') {
                showToast('Full tuition payment successful! Your enrollment is complete.', 'success');
            } else {
                showToast(month ? `${month} payment successful!` : 'Payment plan activated and first payment received!', 'success');
                if (verifyResult.allPaid === true) {
                    showToast('All tuition payments completed! Your enrollment is complete.', 'success');
                }
            }

            paymentState.isProcessing = false;
            
            // Refresh dashboard to update payment status
            setTimeout(() => {
                if (window.loadDashboardData) {
                    window.loadDashboardData(applicationData.id);
                }
            }, 2000);
            
        } else if (verifyResult.rejected) {
            showPaymentNeedsSupport(response.reference, verifyResult.message);
            paymentState.isProcessing = false;
            if (month) lockMonthButtonForSupport(month);
        } else if (verifyResult.verificationErrored) {
            // Paystack's callback reported success, but we couldn't reach our server to confirm it
            // even after retries — the card may already be charged. Don't invite a blind retry:
            // lock this month's button instead of leaving it stuck on "Processing..." or letting a
            // later refresh silently re-enable "Pay Now".
            showToast(
                `We couldn't confirm your ${month || 'tuition'} payment due to a connection issue. ` +
                `If you were charged, please do NOT pay again — contact support with reference "${response.reference}" ` +
                `and we'll verify and credit it manually.`,
                'error'
            );
            paymentState.isProcessing = false;
            if (month) lockMonthButtonForSupport(month);
        } else {
            // Server-confirmed non-success (either Paystack itself, or our verify call, said this
            // genuinely didn't go through) — safe to let the student retry.
            showToast('Payment failed or not verified. Please try again.', 'error');
            paymentState.isProcessing = false;
            // The button is currently stuck on "Processing..." (see initializeMonthlyPayments/
            // initializeTuitionPayments in main.js) — refresh so it returns to a clickable state.
            if (window.loadDashboardData) window.loadDashboardData(applicationData.id);
        }
    } catch (error) {
        console.error('Error handling tuition payment callback:', error);
        showToast('Payment processing error. Please contact support if you were charged.', 'error');
        paymentState.isProcessing = false;
    } finally {
        showPaymentLoading(false);
    }
}

// Shown wherever a monthly plan can't be used (same wording as the server's
// plan_unavailable message in functions/paymentRules.js).
export const PLAN_UNAVAILABLE_MESSAGE = "Monthly payment plans aren't available from December. Please pay upfront.";

// Itemise the registration fee in the modal so the R50 student card is
// never an unexplained extra.
function fillRegistrationFeeBreakdown(applicationData, confirmBtn) {
    const fee = registrationBreakdownCents(applicationData);
    const setText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    };
    setText('appFeeRegistrationLabel', fee.type === 'returning'
        ? 'Registration fee (returning learner)' : 'Registration fee (new learner)');
    setText('appFeeRegistrationAmount', formatRands(fee.registration));
    setText('appFeeStudentCardAmount', formatRands(fee.studentCard));
    setText('appFeeTotalAmount', formatRands(fee.total));
    // Returning learners already have their AMSA app student card.
    const cardRow = document.getElementById('appFeeStudentCardRow');
    if (cardRow) cardRow.hidden = fee.studentCard === 0;
    confirmBtn.innerHTML = `<i class="fas fa-lock"></i> Pay ${formatRands(fee.total)}`;
}

// Application fee modal (compulsory)
// Resolves true when the Paystack popup opened; options.onSettled then reports
// how it ended (see initiatePaystackPayment).
export function showPaystackPaymentModal(applicationData, options = {}) {
    return new Promise((resolve) => {
        const modal = document.getElementById('paystackPaymentModal');
        const confirmBtn = document.getElementById('confirmPaystackPayment');
        const cancelBtn = document.getElementById('cancelPaystackPayment');
        const closeBtn = modal?.querySelector('.close');

        if (!modal || !confirmBtn || !cancelBtn || !closeBtn) {
            console.error('Paystack payment modal not found in DOM');
            showToast('Payment system is not properly configured. Please contact support.', 'error');
            resolve(false);
            return;
        }

        fillRegistrationFeeBreakdown(applicationData, confirmBtn);

        const handleConfirm = async () => {
            modal.style.display = 'none';
            cleanupListeners();
            
            // Process application fee payment
            const result = await initiatePaystackPayment(applicationData, 'application', options);
            resolve(result);
        };

        const handleCancel = () => {
            modal.style.display = 'none';
            cleanupListeners();
            showToast('Application fee payment cancelled. Application cannot be submitted without payment.', 'warning');
            resolve(false);
        };

        const handleModalClick = (e) => {
            if (e.target === modal) handleCancel();
        };

        const cleanupListeners = () => {
            confirmBtn.removeEventListener('click', handleConfirm);
            cancelBtn.removeEventListener('click', handleCancel);
            closeBtn.removeEventListener('click', handleCancel);
            modal.removeEventListener('click', handleModalClick);
        };

        confirmBtn.addEventListener('click', handleConfirm);
        cancelBtn.addEventListener('click', handleCancel);
        closeBtn.addEventListener('click', handleCancel);
        modal.addEventListener('click', handleModalClick);

        modal.style.display = 'flex';
    });
}

// Hide payment plan dropdown and related elements after selection
function hidePaymentPlanDropdown() {
    const paymentPlanSelection = document.querySelector('.payment-plan-selection');
    const paymentPlanSelect = document.getElementById('paymentPlanSelect');
    const paymentCards = document.querySelector('.payment-cards');
    
    console.log('Hiding payment plan dropdown and cards...');
    
    if (paymentPlanSelection) {
        paymentPlanSelection.style.display = 'none';
        console.log('Payment plan selection hidden');
    }
    
    if (paymentPlanSelect) {
        paymentPlanSelect.style.display = 'none';
        console.log('Payment plan select hidden');
    }
    
    // Also hide the payment cards since we've selected a plan
    if (paymentCards) {
        paymentCards.style.display = 'none';
        console.log('Payment cards hidden');
    }
}

// Get display name for payment plan
function getPlanDisplayName(paymentPlan) {
    const planNames = {
        'upfront': 'Upfront Payment',
        'sixMonths': '6 Months Installment',
        'tenMonths': '10 Months Installment'
    };
    return planNames[paymentPlan] || paymentPlan;
}

// Subject fee modal (optional - can be paid later)
export function showSubjectFeeModal(applicationData) {
    return new Promise((resolve) => {
        const modal = document.getElementById('subjectFeeModal');
        const confirmBtn = document.getElementById('confirmSubjectPayment');
        const cancelBtn = document.getElementById('cancelSubjectPayment');
        const closeBtn = modal?.querySelector('.close');
        const paymentPlanSelect = document.getElementById('paymentPlanSelect');

        if (!modal || !confirmBtn || !cancelBtn || !closeBtn || !paymentPlanSelect) {
            console.error('Subject fee modal not found in DOM');
            // If modal doesn't exist, just resolve and continue
            resolve(false);
            return;
        }

        // Update fee display with current application data
        updateFeeDisplay(applicationData);
        
        // Add event listener for payment plan changes
        const handlePlanChange = () => {
            updateFeeDisplay(applicationData);
        };

        const handleConfirm = async () => {
            modal.style.display = 'none';
            cleanupListeners();
            
            // Update application data with selected payment plan
            applicationData.paymentPlan = paymentPlanSelect.value;
            
            // Save payment plan to database
            await savePaymentPlan(applicationData.id, paymentPlanSelect.value);
            
            const result = await initiatePaystackPayment(applicationData, 'subjects');
            resolve(result);
        };

        const handleCancel = () => {
            modal.style.display = 'none';
            cleanupListeners();
            showToast('You can pay subject fees later. Your application has been submitted.', 'info');
            resolve(false);
        };

        const handleModalClick = (e) => {
            if (e.target === modal) handleCancel();
        };

        const cleanupListeners = () => {
            confirmBtn.removeEventListener('click', handleConfirm);
            cancelBtn.removeEventListener('click', handleCancel);
            closeBtn.removeEventListener('click', handleCancel);
            modal.removeEventListener('click', handleModalClick);
            paymentPlanSelect.removeEventListener('change', handlePlanChange);
        };

        confirmBtn.addEventListener('click', handleConfirm);
        cancelBtn.addEventListener('click', handleCancel);
        closeBtn.addEventListener('click', handleCancel);
        modal.addEventListener('click', handleModalClick);
        paymentPlanSelect.addEventListener('change', handlePlanChange);

        modal.style.display = 'flex';
    });
}

// Save payment plan to database and hide dropdown
export async function savePaymentPlan(applicationId, paymentPlan) {
    const appRef = window.firebaseDoc(window.firebaseDb, 'applications', applicationId);
    const updateData = {
        paymentPlan: paymentPlan,
        updatedAt: window.firebaseServerTimestamp ? window.firebaseServerTimestamp() : new Date()
    };
    // Keep an existing start date: the schedule (and the server's check of
    // which months are due) is worked out from it.
    const docSnap = await window.firebaseGetDoc(appRef);
    if (!docSnap.exists() || !docSnap.data().paymentStartDate) {
        updateData.paymentStartDate = new Date().toISOString();
    }
    await window.firebaseSetDoc(appRef, updateData, { merge: true });
    
    // Hide the payment plan dropdown after selection
    hidePaymentPlanDropdown();
}

export function handlePaymentCancel(applicationId) {
    showToast('Payment was cancelled. You can retry payment later.', 'info');
    setTimeout(() => {
        window.location.href = '/applications.html';
    }, 3000);
}

// Show dashboard section
function showDashboardSection(applicationData) {
    const dashboardSection = document.getElementById('dashboardSection');
    const applicationSection = document.getElementById('applicationSection');
    const applicationStatus = document.getElementById('applicationStatus');
    
    if (dashboardSection) {
        dashboardSection.style.display = 'block';
        if (applicationSection) applicationSection.style.display = 'none';
        if (applicationStatus) applicationStatus.style.display = 'none';
        
        // Load dashboard data
        if (window.loadDashboardData) {
            window.loadDashboardData(applicationData.id);
        }
    } else {
        // Fallback to original status section
        showSection('status');
    }
}

// Generate the monthly payment rows for the student's schedule (the same
// schedule the server enforces: feeRules.getScheduledMonthKeys).
// "Overdue" tag next to a month's name in the list.
function overdueTag() {
    const tag = document.createElement('span');
    tag.className = 'overdue-tag';
    tag.textContent = 'Overdue';
    return tag;
}

// Alert for months not paid by their last day (overdueMonths in feeRules.js);
// nothing when none are overdue.
function renderOverdueAlert(container, overdue) {
    if (overdue.length === 0) return;
    const alert = document.createElement('div');
    alert.className = 'alert alert-danger overdue-alert';
    alert.setAttribute('role', 'alert');
    const title = document.createElement('strong');
    title.textContent = overdue.length === 1 ? 'Payment overdue: ' : 'Payments overdue: ';
    alert.appendChild(title);
    const months = overdue.map((m) => `${m.label} (due by ${formatDueDate(m.dueDate)})`).join(', ');
    alert.appendChild(document.createTextNode(`${months}. Please pay as soon as possible, or contact AMSA. `
        + `Learners who don't pay by the 5th may be deregistered, and re-registering costs ${formatRands(FEES_CENTS.registration.reregistration)}.`));
    container.appendChild(alert);
}

// AMSA's payment terms (2027 fee invoice), shown under every monthly plan.
function renderPaymentTerms(container) {
    const terms = document.createElement('div');
    terms.className = 'payment-terms';
    const title = document.createElement('h5');
    title.textContent = 'Payment terms';
    terms.appendChild(title);
    const list = document.createElement('ul');
    [
        'Payments must be made by the 2nd of every month.',
        'If you miss the 2nd, you can still pay until the 5th of the same month.',
        `If a payment isn't made by the 5th, the learner will be deregistered. Re-registration costs ${formatRands(FEES_CENTS.registration.reregistration)}.`,
        'If you chose your plan after the 5th, that month is due within 5 days.',
    ].forEach((text) => {
        const li = document.createElement('li');
        li.textContent = text;
        list.appendChild(li);
    });
    terms.appendChild(list);
    container.appendChild(terms);
}

export function generateMonthlyPayments(applicationData, paymentPlan, now = new Date()) {
    const monthlyPaymentsContainer = document.getElementById('monthlyPayments');
    if (!monthlyPaymentsContainer) {
        console.error('Monthly payments container not found');
        return;
    }

    monthlyPaymentsContainer.innerHTML = '';
    monthlyPaymentsContainer.style.display = 'block';

    const subjectCount = applicationData.selectedSubjects?.length || 0;
    if (subjectCount === 0) {
        monthlyPaymentsContainer.innerHTML = '<p>No subjects selected</p>';
        return;
    }

    const schedule = scheduleFor(applicationData, paymentPlan);
    if (schedule.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'alert alert-info';
        empty.textContent = PLAN_UNAVAILABLE_MESSAGE;
        monthlyPaymentsContainer.appendChild(empty);
        return;
    }

    const overdue = overdueMonths(applicationData, now.toISOString());
    const overdueKeys = new Set(overdue.map((m) => m.key));
    renderOverdueAlert(monthlyPaymentsContainer, overdue);

    if (paymentPlan === 'sixMonths') {
        renderFlexibleMonths(monthlyPaymentsContainer, applicationData, schedule, overdueKeys);
        renderPaymentTerms(monthlyPaymentsContainer);
        return;
    }

    const monthlyCalculation = calculateMonthlyAmount(subjectCount, paymentPlan);
    const monthsCount = paymentPlan === 'sixMonths' ? 6 : 10;
    // Months waived on re-registration are never shown to the learner.
    const waived = waivedKeySet(applicationData, schedule);
    const shown = schedule.filter((m) => !waived.has(m.key));
    const first = shown[0] || schedule[0];
    const last = schedule[schedule.length - 1];
    const totalCents = planTotalCents(applicationData, paymentPlan);

    const header = document.createElement('h4');
    header.textContent = `${monthsCount}-Month Payment Plan`;
    header.style.marginBottom = '20px';
    header.style.color = 'var(--navy)';
    monthlyPaymentsContainer.appendChild(header);

    const description = document.createElement('p');
    description.textContent = schedule.length === 1
        ? `Your plan is paid in ${last.label}: all ${last.instalments} instalments of R${monthlyCalculation.monthlyDisplayAmount}, because the academy closes in November.`
        : `Pay R${monthlyCalculation.monthlyDisplayAmount} per month from ${first.label} to ${last.label}.`
            + (last.instalments > 1 ? ` ${last.label} covers ${last.instalments} instalments, because the academy closes in November.` : '')
            + ' Click "Pay Now" for each month when you\'re ready to pay.';
    description.style.marginBottom = '20px';
    description.style.color = '#666';
    monthlyPaymentsContainer.appendChild(description);

    const monthsList = document.createElement('div');
    monthsList.className = 'monthly-payments-list';

    let instalmentNumber = 0;
    schedule.forEach((month) => {
        const firstInstalment = instalmentNumber + 1;
        instalmentNumber += month.instalments;
        const amount = formatRands(monthlyCalculation.monthlyAmount * month.instalments);
        if (waived.has(month.key)) return;
        const coverage = month.instalments > 1
            ? `Payments ${firstInstalment}–${instalmentNumber} of ${monthsCount} (${month.instalments} instalments)`
            : `Payment ${firstInstalment} of ${monthsCount}`;
        const isPaid = checkIfMonthIsPaid(applicationData, month.label);

        const monthItem = document.createElement('div');
        monthItem.className = 'month-payment-item';
        monthItem.innerHTML = `
            <div class="month-info">
                <span class="month-name">${month.label}</span>${overdueKeys.has(month.key) && !isPaid ? '<span class="overdue-tag">Overdue</span>' : ''}
                <span class="month-amount">${amount}</span>
                <small>${coverage}</small>
            </div>
            <button class="btn ${isPaid ? 'btn-success' : 'btn-primary'} pay-month-btn"
                    data-month="${month.label}"
                    data-plan="${paymentPlan}"
                    ${isPaid ? 'disabled' : ''}>
                ${isPaid ? '✓ Paid' : 'Pay Now'}
            </button>
        `;
        if (isPaid) monthItem.classList.add('paid');
        monthsList.appendChild(monthItem);
    });

    monthlyPaymentsContainer.appendChild(monthsList);

    const totalSection = document.createElement('div');
    totalSection.className = 'payment-total';
    totalSection.style.marginTop = '20px';
    totalSection.style.padding = '15px';
    totalSection.style.backgroundColor = '#f8f9fa';
    totalSection.style.borderRadius = '8px';
    totalSection.style.textAlign = 'center';
    totalSection.innerHTML = `
        <strong>Total Amount: ${formatRands(totalCents)}</strong><br>
        <small>${waived.size > 0 ? `Instalments of R${monthlyCalculation.monthlyDisplayAmount}` : `${monthsCount} instalments of R${monthlyCalculation.monthlyDisplayAmount}`}</small>
    `;
    monthlyPaymentsContainer.appendChild(totalSection);
    renderPaymentTerms(monthlyPaymentsContainer);
}

const monthInputId = (label) => `amount-${monthLabelToKey(label)}`;

// The flexible 6-month list: every unpaid month has an amount box (prefilled
// with the even split of what's left), its limits, and an inline error; Pay
// stays disabled until the amount is valid (data-blocked when nothing is due, so ui.js keeps it disabled). The last month is
// fixed at the balance. The server re-checks every bound.
function renderFlexibleMonths(container, applicationData, schedule, overdueKeys = new Set()) {
    // Months waived on re-registration are never shown; the bounds still get
    // the whole schedule, which is what the server checks against.
    const waived = waivedKeySet(applicationData, schedule);
    const shown = schedule.filter((m) => !waived.has(m.key));
    const totalCents = planTotalCents(applicationData, 'sixMonths');
    const paidCents = paidTuitionCents(applicationData);
    const balanceCents = Math.max(totalCents - paidCents, 0);
    const last = shown[shown.length - 1] || schedule[schedule.length - 1];

    const header = document.createElement('h4');
    header.textContent = '6-Month Flexible Plan';
    header.style.marginBottom = '20px';
    header.style.color = 'var(--navy)';
    container.appendChild(header);

    const description = document.createElement('p');
    description.textContent = balanceCents === 0
        ? 'Nothing left to pay: your 6-month plan is fully paid. Thank you!'
        : `${describeSchedule(shown, 'sixMonths')} Remaining balance: ${formatRands(balanceCents)}.`;
    description.style.marginBottom = '20px';
    description.style.color = '#666';
    container.appendChild(description);

    const monthsList = document.createElement('div');
    monthsList.className = 'monthly-payments-list';

    shown.forEach((month) => {
        const payment = (applicationData.payments || {})[month.key];
        const isPaid = Boolean(payment && payment.paid === true);
        const bounds = isPaid ? null : flexibleMonthBounds(applicationData, schedule, month.key);
        const nothingDue = !isPaid && bounds.balanceCents === 0;
        const id = monthInputId(month.label);

        const item = document.createElement('div');
        item.className = 'month-payment-item';
        if (isPaid) item.classList.add('paid');

        const info = document.createElement('div');
        info.className = 'month-info';
        const name = document.createElement('span');
        name.className = 'month-name';
        name.textContent = month.label;
        info.appendChild(name);
        if (!isPaid && overdueKeys.has(month.key)) info.appendChild(overdueTag());

        if (isPaid) {
            const paid = document.createElement('span');
            paid.className = 'month-amount';
            paid.textContent = typeof payment.amount === 'number' ? `Paid ${formatRands(Math.round(payment.amount * 100))}` : 'Paid';
            info.appendChild(paid);
        } else if (nothingDue) {
            const none = document.createElement('small');
            none.textContent = 'Nothing left to pay';
            info.appendChild(none);
        } else {
            const label = document.createElement('label');
            label.htmlFor = id;
            label.textContent = `Amount for ${month.label} (R)`;
            const input = document.createElement('input');
            input.id = id;
            input.type = 'text';
            input.inputMode = 'decimal';
            input.autocomplete = 'off';
            input.className = 'month-amount-input';
            input.value = (bounds.suggestedCents / 100).toFixed(2);
            input.readOnly = bounds.isLast;
            const hint = document.createElement('small');
            hint.id = `${id}-hint`;
            hint.textContent = bounds.isLast
                ? `Last month: pays your remaining balance of ${formatRands(bounds.balanceCents)}`
                : `Min ${formatRands(bounds.minCents)} · Max ${formatRands(bounds.maxCents)}`;
            const error = document.createElement('small');
            error.id = `${id}-error`;
            error.className = 'field-error';
            error.setAttribute('role', 'alert');
            input.setAttribute('aria-describedby', `${hint.id} ${error.id}`);
            info.append(label, input, hint, error);
        }

        const button = document.createElement('button');
        button.className = `btn ${isPaid ? 'btn-success' : 'btn-primary'} pay-month-btn`;
        button.setAttribute('data-month', month.label);
        button.setAttribute('data-plan', 'sixMonths');
        button.textContent = isPaid ? '✓ Paid' : (nothingDue ? 'Nothing due' : 'Pay Now');
        button.disabled = isPaid || nothingDue;
        if (nothingDue) button.setAttribute('data-blocked', 'nothing-due');

        item.append(info, button);
        monthsList.appendChild(item);

        const input = item.querySelector('input');
        if (input) {
            const validate = () => {
                const check = checkFlexibleAmount(input.value, bounds);
                const error = document.getElementById(`${id}-error`) || item.querySelector('.field-error');
                error.textContent = check.ok ? '' : check.error;
                input.setAttribute('aria-invalid', String(!check.ok));
                button.disabled = !check.ok;
            };
            input.addEventListener('input', validate);
            input.addEventListener('blur', validate);
            validate();
        }
    });

    container.appendChild(monthsList);

    const totalSection = document.createElement('div');
    totalSection.className = 'payment-total';
    totalSection.style.marginTop = '20px';
    totalSection.style.padding = '15px';
    totalSection.style.backgroundColor = '#f8f9fa';
    totalSection.style.borderRadius = '8px';
    totalSection.style.textAlign = 'center';
    totalSection.innerHTML = `
        <strong>Total: ${formatRands(totalCents)}</strong><br>
        <small>Paid ${formatRands(paidCents)} · Balance ${formatRands(balanceCents)} · ${last.label} clears the balance</small>
    `;
    container.appendChild(totalSection);
}

// The amount (in cents) typed in a 6-month row's box, or null if there is
// no box for that month or the text isn't a valid amount.
export function monthAmountCents(monthLabel) {
    const input = document.getElementById(monthInputId(monthLabel));
    return input ? parseRandsToCents(input.value) : null;
}

// A plan card was clicked. The flexible 6-month plan doesn't charge from the
// card: it saves the plan and shows the months, where the student chooses
// each amount. Other plans charge straight away (first instalment / upfront).
export async function startPlanFromCard(applicationData, paymentPlan) {
    const schedule = scheduleFor(applicationData, 'sixMonths');
    if (paymentPlan === 'sixMonths' && schedule.length === 0) {
        showToast(PLAN_UNAVAILABLE_MESSAGE, 'error');
        return false;
    }
    await savePaymentPlan(applicationData.id, paymentPlan);
    applicationData.paymentPlan = paymentPlan;
    if (!applicationData.paymentStartDate) applicationData.paymentStartDate = new Date().toISOString();
    if (paymentPlan !== 'sixMonths') {
        return initiateTuitionPayment(applicationData, paymentPlan, null);
    }
    showToast(`6-month plan saved. Choose how much to pay for ${schedule[0].label} below.`, 'success');
    if (window.loadDashboardData) window.loadDashboardData(applicationData.id);
    return 'choose-amount';
}

// Used when we genuinely don't know if a month's payment went through (verification call itself
// failed after retries) — locks that one button so the student can't blindly retry a payment that
// may have already succeeded, instead of silently resetting it to "Pay Now" on the next refresh.
function lockMonthButtonForSupport(month) {
    const btn = document.querySelector(`.pay-month-btn[data-month="${month}"]`);
    if (!btn) return;
    btn.disabled = true;
    btn.removeAttribute('data-original-content'); // don't let updateButtonState restore stale markup later
    btn.classList.remove('btn-primary', 'btn-success');
    btn.classList.add('btn-warning');
    btn.innerHTML = '<i class="fas fa-headset"></i> Contact Support';
}

// FIXED: Check if month is paid - properly handles Firebase nested structure
function checkIfMonthIsPaid(applicationData, monthName) {
    const monthKey = monthName.toLowerCase().replace(/ /g, '_');
    
    // Check for nested payments structure (payments.october_2025.paid)
    if (applicationData.payments && applicationData.payments[monthKey]) {
        console.log(`Found payment for ${monthName}:`, applicationData.payments[monthKey]);
        return applicationData.payments[monthKey].paid === true;
    }
    
    // Check for direct payment object in applicationData
    const paymentKey = `payments.${monthKey}`;
    if (applicationData[paymentKey]) {
        console.log(`Found direct payment for ${monthName}:`, applicationData[paymentKey]);
        return applicationData[paymentKey].paid === true;
    }
    
    // Debug: Log all payment-related keys
    const paymentKeys = Object.keys(applicationData).filter(key => key.includes('payments'));
    console.log('All payment-related keys:', paymentKeys);
    
    return false;
}

// Check if application is approved for tuition payment
export function canPayTuition(applicationData) {
    return applicationData.status === 'approved';
}

// Initialize payment plan selection
export function initializePaymentPlanSelection(applicationData) {
    const paymentPlanSelect = document.getElementById('paymentPlanSelect');
    if (!paymentPlanSelect) return;

    paymentPlanSelect.addEventListener('change', async (e) => {
        const selectedPlan = e.target.value;
        
        if (!selectedPlan) return;
        
        // Show confirmation modal
        const confirmed = await showPaymentPlanConfirmationModal(applicationData, selectedPlan);
        
        if (!confirmed) {
            // Reset selection if cancelled
            paymentPlanSelect.value = '';
            return;
        }
        
        // Update application data
        applicationData.paymentPlan = selectedPlan;
        
        // Refresh dashboard to show monthly payments
        if (window.loadDashboardData) {
            window.loadDashboardData(applicationData.id);
        }
    });
}

// Check and hide payment plan dropdown if plan is already selected
export function checkAndHidePaymentPlan(applicationData) {
    const plan = applicationData.paymentPlan;
    // A saved (never paid) monthly plan with no months left (from December):
    // keep the plan cards so the learner can pay upfront (see ui.js).
    if ((plan === 'sixMonths' || plan === 'tenMonths') && scheduleFor(applicationData, plan).length === 0) return;
    if (applicationData.paymentPlan) {
        console.log('Payment plan already selected:', applicationData.paymentPlan);
        hidePaymentPlanDropdown();
        
        // If it's an installment plan, generate monthly payments
        if (applicationData.paymentPlan !== 'upfront') {
            generateMonthlyPayments(applicationData, applicationData.paymentPlan);
        }
    }
}

// Payment Plan Confirmation Modal
export function showPaymentPlanConfirmationModal(applicationData, paymentPlan) {
    return new Promise((resolve) => {
        // Create modal if it doesn't exist
        let modal = document.getElementById('paymentPlanConfirmationModal');
        
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'paymentPlanConfirmationModal';
            modal.className = 'modal';
            modal.style.display = 'none';
            modal.innerHTML = `
                <div class="modal-content">
                    <div class="modal-header">
                        <h3>Confirm Payment Plan</h3>
                        <span class="close">&times;</span>
                    </div>
                    <div class="modal-body">
                        <div class="payment-plan-confirmation">
                            <p><strong>Are you sure you want to select the <span id="confirmPlanName">${paymentPlan}</span> payment plan?</strong></p>
                            <div class="plan-details" id="confirmPlanDetails">
                                </div>
                            <p>Once confirmed, you will see a list of monthly payments that you can pay individually.</p>
                            <div class="payment-security">
                                <i class="fas fa-lock"></i>
                                <span>You can change your payment plan later if needed</span>
                            </div>
                        </div>
                    </div>
                    <div class="modal-footer">
                        <button id="confirmPlanSelection" class="btn btn-primary">
                            <i class="fas fa-check"></i> Confirm Payment Plan
                        </button>
                        <button id="cancelPlanSelection" class="btn btn-secondary">Cancel</button>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);
        }

        const confirmBtn = document.getElementById('confirmPlanSelection');
        const cancelBtn = document.getElementById('cancelPlanSelection');
        const closeBtn = modal.querySelector('.close');
        const planNameElement = document.getElementById('confirmPlanName');
        const planDetailsElement = document.getElementById('confirmPlanDetails');

        if (!confirmBtn || !cancelBtn || !closeBtn || !planNameElement || !planDetailsElement) {
            console.error('Payment plan confirmation modal elements not found');
            resolve(false);
            return;
        }

        // Update modal content based on selected plan
        const subjectCount = applicationData.selectedSubjects?.length || 0;
        const planDisplayName = getPlanDisplayName(paymentPlan);
        planNameElement.textContent = planDisplayName;

        // Calculate and display plan details
        let planDetails = '';
        if (paymentPlan === 'upfront') {
            const feeCalculation = calculateSubjectFees(subjectCount, paymentPlan);
            planDetails = `
                <div class="fee-breakdown">
                    <p><strong>Upfront Payment Details:</strong></p>
                    <p>Subjects: ${subjectCount}</p>
                    <p>Total Amount: <strong>R${feeCalculation.displayAmount}</strong></p>
                    <p class="savings-note">💡 Save ${formatRands(upfrontSavingCents(subjectCount))} compared to the 10-month plan</p>
                </div>
            `;
        } else {
            const monthlyCalculation = calculateMonthlyAmount(subjectCount, paymentPlan);
            const months = paymentPlan === 'sixMonths' ? 6 : 10;
            planDetails = `
                <div class="fee-breakdown">
                    <p><strong>${paymentPlan === 'sixMonths' ? '6-Month Flexible Plan' : `${months}-Month Installment Plan`}:</strong></p>
                    <p>Subjects: ${subjectCount}</p>
                    <p>${paymentPlan === 'sixMonths'
                        ? `Each month: any amount from <strong>${formatRands(FLEXIBLE_MINIMUM_CENTS)}</strong> (suggested ${formatRands(suggestedFirstMonthCents(applicationData) || monthlyCalculation.monthlyAmount)})`
                        : `Monthly Payment: <strong>R${monthlyCalculation.monthlyDisplayAmount}</strong>`}</p>
                    <p>Total Amount: <strong>R${monthlyCalculation.totalDisplayAmount}</strong></p>
                    <p>Payments: ${describeSchedule(scheduleFor(applicationData, paymentPlan), paymentPlan) || PLAN_UNAVAILABLE_MESSAGE}</p>
                </div>
            `;
        }
        planDetailsElement.innerHTML = planDetails;

        const handleConfirm = async () => {
            modal.style.display = 'none';
            cleanupListeners();
            resolve(true);
        };

        const handleCancel = () => {
            modal.style.display = 'none';
            cleanupListeners();
            resolve(false);
        };

        const handleModalClick = (e) => {
            if (e.target === modal) handleCancel();
        };

        const cleanupListeners = () => {
            confirmBtn.removeEventListener('click', handleConfirm);
            cancelBtn.removeEventListener('click', handleCancel);
            closeBtn.removeEventListener('click', handleCancel);
            modal.removeEventListener('click', handleModalClick);
        };

        confirmBtn.addEventListener('click', handleConfirm);
        cancelBtn.addEventListener('click', handleCancel);
        closeBtn.addEventListener('click', handleCancel);
        modal.addEventListener('click', handleModalClick);

        modal.style.display = 'flex';
    });
}

// Export for use in other modules
export { paymentState };
