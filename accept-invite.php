<?php
header('Referrer-Policy: no-referrer');
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#f4faff">
  <title>Accept Invitation | TCC Boarding House</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <section class="login-screen">
    <div class="login-art">
      <div class="brand">
        <span class="brand-mark"><svg class="icon" viewBox="0 0 24 24"><path d="m3 11 9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/><path d="M9 10h6"/></svg></span>
        <span>TCC Boarding House</span>
      </div>
      <div class="art-copy">
        <span class="eyebrow">Your home, all in one place</span>
        <h1>Welcome<br>to your home.</h1>
        <p>Set a password to open your Tenant Portal and see your room, rent, and maintenance requests.</p>
      </div>
      <div class="quote">A little more organized. A lot more at home.</div>
    </div>
    <div class="login-panel">
      <form class="login-card" id="acceptInviteForm">
        <h2>Set up your portal</h2>
        <p class="intro">Create a password to finish accepting your invitation.</p>
        <div class="field">
          <label for="invitePassword">New password</label>
          <input id="invitePassword" type="password" autocomplete="new-password" minlength="12" maxlength="200" required>
        </div>
        <div class="field">
          <label for="invitePasswordConfirm">Confirm new password</label>
          <input id="invitePasswordConfirm" type="password" autocomplete="new-password" minlength="12" maxlength="200" required>
        </div>
        <p class="login-error hidden" id="inviteError" role="alert"></p>
        <p class="success-message hidden" id="inviteSuccess" role="status"></p>
        <button class="primary-button login-submit" type="submit">Create account</button>
        <p class="tenant-login-note"><a class="text-button" href="index.html">Return to sign in</a></p>
      </form>
    </div>
  </section>
  <script>
    const form = document.getElementById("acceptInviteForm");
    const errorMessage = document.getElementById("inviteError");
    const successMessage = document.getElementById("inviteSuccess");
    const inviteToken = new URLSearchParams(window.location.search).get("token") || "";

    form.addEventListener("submit", async event => {
      event.preventDefault();
      errorMessage.classList.add("hidden");
      successMessage.classList.add("hidden");
      const password = document.getElementById("invitePassword").value;
      if (password !== document.getElementById("invitePasswordConfirm").value) {
        errorMessage.textContent = "The passwords do not match.";
        errorMessage.classList.remove("hidden");
        return;
      }

      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      try {
        const response = await fetch("api.php?action=accept_invitation", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ token: inviteToken, password })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "This invitation could not be accepted.");
        form.reset();
        submit.classList.add("hidden");
        successMessage.textContent = `Your resident account for ${result.email} is ready. Sign in to open your portal.`;
        successMessage.classList.remove("hidden");
        window.history.replaceState(null, "", window.location.pathname);
      } catch (error) {
        errorMessage.textContent = error.message;
        errorMessage.classList.remove("hidden");
      } finally {
        submit.disabled = false;
      }
    });
  </script>
</body>
</html>
