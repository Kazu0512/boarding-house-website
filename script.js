const loginForm = document.getElementById("loginForm");
const loginError = document.getElementById("loginError");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const togglePassword = document.getElementById("togglePassword");
const forgotPassword = document.getElementById("forgotPassword");
const notice = document.getElementById("notice");
const loginButton = loginForm.querySelector('button[type="submit"]');
const originalLoginButtonMarkup = loginButton.innerHTML;
let apiAvailable = false;

function setLoginError(message) {
  loginError.textContent = message;
  loginError.classList.toggle("hidden", !message);
}

function showNotice(message) {
  notice.textContent = message;
  notice.classList.remove("hidden");
  window.clearTimeout(window.loginNoticeTimer);
  window.loginNoticeTimer = window.setTimeout(() => notice.classList.add("hidden"), 3500);
}

async function apiRequest(action, options = {}) {
  const headers = { Accept: "application/json" };
  const request = {
    method: options.method || "GET",
    credentials: "same-origin",
    headers
  };
  if (options.signal) request.signal = options.signal;
  if (options.body) {
    headers["Content-Type"] = "application/json";
    request.body = JSON.stringify(options.body);
  }

  let response;
  try {
    response = await fetch(`api.php?action=${encodeURIComponent(action)}`, request);
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Error("The PHP sign-in service is unavailable. GitHub Pages only hosts static files and cannot run the PHP/MySQL management portal. The public website is still available.");
  }

  let result;
  let responseBody;
  try {
    responseBody = await response.text();
    result = JSON.parse(responseBody);
  } catch (error) {
    if (typeof responseBody === "string" && /^\s*<\?php\b/i.test(responseBody)) {
      throw new Error("This server is showing the PHP source instead of running it. Sign-in requires PHP and MySQL. Do not leave PHP files publicly served as text; move the portal to a PHP-enabled host.");
    }
    throw new Error("The PHP sign-in service did not return JSON. GitHub Pages only hosts static files and cannot run the PHP/MySQL management portal. The public website is still available.");
  }
  apiAvailable = true;
  if (!response.ok) {
    throw new Error(result.error || "The request could not be completed.");
  }
  return result;
}

togglePassword.addEventListener("click", () => {
  const visible = passwordInput.type === "password";
  passwordInput.type = visible ? "text" : "password";
  togglePassword.setAttribute("aria-label", visible ? "Hide password" : "Show password");
});

forgotPassword.addEventListener("click", () => {
  showNotice("Ask your system administrator to reset your manager password.");
});

loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = loginButton;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);

  button.disabled = true;
  button.textContent = "Signing in...";
  setLoginError("");

  try {
    const result = await apiRequest("login", {
      method: "POST",
      signal: controller.signal,
      body: {
        email: emailInput.value.trim(),
        password: passwordInput.value
      }
    });
    window.location.href = "app.html";
  } catch (error) {
    if (error.name === "AbortError") {
      setLoginError("Sign-in timed out. Check that MySQL is running in XAMPP, then try again.");
    } else {
      setLoginError(error.message);
    }
  } finally {
    window.clearTimeout(timeout);
    button.innerHTML = originalLoginButtonMarkup;
    button.disabled = false;
  }
});

apiRequest("session").then(result => {
  loginButton.disabled = false;
  if (result.authenticated) window.location.href = "app.html";
}).catch(error => {
  setLoginError(error.message);
  loginButton.disabled = !apiAvailable;
});
