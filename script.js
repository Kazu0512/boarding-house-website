const loginForm = document.getElementById("loginForm");
const loginError = document.getElementById("loginError");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const togglePassword = document.getElementById("togglePassword");
const forgotPassword = document.getElementById("forgotPassword");
const notice = document.getElementById("notice");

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
  if (options.body) {
    headers["Content-Type"] = "application/json";
    request.body = JSON.stringify(options.body);
  }

  let response;
  try {
    response = await fetch(`api.php?action=${encodeURIComponent(action)}`, request);
  } catch (error) {
    throw new Error("Cannot reach the server. Open the site through XAMPP at http://localhost/BoardingHouse/");
  }

  let result;
  try {
    result = await response.json();
  } catch (error) {
    throw new Error("The server returned an invalid response.");
  }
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
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const originalMarkup = button.innerHTML;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);

  button.disabled = true;
  button.textContent = "Signing in...";
  setLoginError("");

  try {
    const response = await fetch("api.php?action=login", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      signal: controller.signal,
      body: JSON.stringify({
        email: emailInput.value.trim(),
        password: passwordInput.value
      })
    });
    let result;
    try {
      result = await response.json();
    } catch (error) {
      throw new Error("The server returned an invalid response.");
    }
    if (!response.ok) throw new Error(result.error || "Sign-in failed.");
    window.location.href = "app.html";
  } catch (error) {
    if (error.name === "AbortError") {
      setLoginError("Sign-in timed out. Check that MySQL is running in XAMPP, then try again.");
    } else {
      setLoginError(error.message);
    }
  } finally {
    window.clearTimeout(timeout);
    button.innerHTML = originalMarkup;
    button.disabled = false;
  }
});

apiRequest("session").then(result => {
  if (result.authenticated) window.location.href = "app.html";
}).catch(error => {
  setLoginError(error.message);
});
