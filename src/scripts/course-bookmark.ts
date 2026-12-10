import { profileStorage } from './profile-storage';
import { refreshCourseDetails } from './course-metadata';
import { saveEditedPlaylist, saveImportedCourse, type ImportedCourse, type ImportedVideo } from './imported-courses';

const newCourseValue = 'new';
const lastDestinationKey = 'courseyt.last-save-course';

function containsVideo(course: ImportedCourse, videoId: string) {
  return course.videos?.some((video) => video.videoId === videoId) ?? false;
}

export function setupCourseBookmark(search: HTMLElement, activeCourses: () => ImportedCourse[], refreshLibrary: () => void) {
  const dialog = search.querySelector<HTMLDialogElement>('#course-save-dialog')!;
  const form = dialog.querySelector<HTMLFormElement>('form')!;
  const videoTitle = form.querySelector<HTMLElement>('#course-save-video')!;
  const destinations = form.querySelector<HTMLFieldSetElement>('.course-save-destinations')!;
  const options = destinations.querySelector<HTMLElement>('[data-course-save-options]')!;
  const optionTemplate = form.querySelector<HTMLTemplateElement>('#course-save-option')!;
  const filterField = destinations.querySelector<HTMLElement>('[data-course-save-filter]')!;
  const filter = filterField.querySelector('input')!;
  const empty = destinations.querySelector<HTMLElement>('[data-course-save-empty]')!;
  const create = destinations.querySelector<HTMLInputElement>('.course-destination-new input')!;
  const newCourse = form.querySelector<HTMLElement>('[data-new-course]')!;
  const title = newCourse.querySelector<HTMLInputElement>('input')!;
  const conversion = form.querySelector<HTMLElement>('[data-confirm-conversion]')!;
  const confirm = conversion.querySelector<HTMLInputElement>('input')!;
  const save = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const status = form.querySelector<HTMLElement>('.course-save-status')!;
  const announcement = search.querySelector<HTMLElement>('[data-bookmark-announcement]')!;
  let selected: { video: ImportedVideo; opener: HTMLButtonElement } | undefined;
  let courses: ImportedCourse[] = [];
  let request: AbortController | undefined;
  let noticeTimer = 0;
  let lastDestination: string | null = null;
  try {
    lastDestination = profileStorage.getItem(lastDestinationKey);
  } catch {
    // Course selection still works when preferences cannot be read.
  }

  function updateButton(button: HTMLButtonElement, saved: boolean) {
    button.classList.toggle('is-saved', saved);
    button.title = saved ? 'Saved to a course' : 'Save to course';
    if (saved) button.setAttribute('aria-description', 'Saved to a course');
    else button.removeAttribute('aria-description');
  }

  function checkedDestination() {
    return destinations.querySelector<HTMLInputElement>('input[name="course-destination"]:checked');
  }

  function filterChoices() {
    const term = filter.value.trim().toLocaleLowerCase();
    let matches = 0;
    for (const option of options.querySelectorAll<HTMLLabelElement>('.course-destination')) {
      const label = option.querySelector('[data-course-option-title]')!.textContent!;
      option.hidden = !label.toLocaleLowerCase().includes(term);
      if (option.hidden) option.querySelector('input')!.checked = false;
      else matches++;
    }
    empty.hidden = matches > 0;
    empty.textContent = courses.length ? 'No courses match your filter.' : 'Create a course to save your first video.';
  }

  function renderChoices(value = '') {
    if (!selected) return;
    const { videoId } = selected.video;
    courses = activeCourses().toSorted((a, b) => Number(b.id === lastDestination) - Number(a.id === lastDestination));
    filterField.hidden = courses.length <= 8;
    if (filterField.hidden) filter.value = '';
    options.replaceChildren(...courses.map((course) => {
      const option = document.importNode(optionTemplate.content, true);
      const input = option.querySelector('input')!;
      const duplicate = containsVideo(course, videoId);
      input.value = course.id;
      input.disabled = duplicate;
      input.checked = !duplicate && course.id === value;
      option.querySelector('[data-course-option-title]')!.textContent = course.title;
      option.querySelector<HTMLElement>('.course-destination-saved')!.hidden = !duplicate;
      return option;
    }));
    create.checked = value === newCourseValue || courses.every((course) => containsVideo(course, videoId));
    filterChoices();
    updateFields();
  }

  function updateFields() {
    const value = checkedDestination()?.value;
    const course = courses.find(({ id }) => id === value);
    const creating = value === newCourseValue;
    newCourse.hidden = !creating;
    title.required = creating;
    conversion.hidden = course?.kind !== 'playlist';
    save.textContent = creating ? 'Create and save' : conversion.hidden ? 'Save' : 'Convert and save';
    save.disabled = !value || (creating && !title.value.trim()) || (!conversion.hidden && !confirm.checked);
  }

  function focusDestination() {
    const checked = checkedDestination();
    if (checked === create) title.focus({ preventScroll: true });
    else (checked ?? destinations.querySelector<HTMLInputElement>('.course-destination:not([hidden]) input:enabled'))
      ?.focus({ preventScroll: true });
  }

  function setLoading(loading: boolean) {
    destinations.disabled = confirm.disabled = loading;
    if (loading) save.setAttribute('aria-disabled', 'true');
    else save.removeAttribute('aria-disabled');
  }

  function clearNotice() {
    clearTimeout(noticeTimer);
    announcement.textContent = '';
  }

  function close() {
    const previous = selected;
    selected = undefined;
    request?.abort();
    request = undefined;
    setLoading(false);
    clearNotice();
    if (!dialog.open) return;
    dialog.close();
    if (previous?.opener.checkVisibility()) previous.opener.focus({ preventScroll: true });
  }

  function attach(button: HTMLButtonElement, videoId: string, label: string, saved: boolean) {
    button.setAttribute('aria-label', `Save ${label} to a course`);
    updateButton(button, saved);
    button.addEventListener('click', () => {
      selected = { video: { videoId, title: label, chapters: [] }, opener: button };
      videoTitle.textContent = label;
      form.reset();
      title.setCustomValidity('');
      clearNotice();
      status.textContent = '';
      renderChoices();
      updateButton(button, courses.some((course) => containsVideo(course, videoId)));
      dialog.showModal();
      options.scrollTop = 0;
      focusDestination();
    });
  }

  function saved(course: ImportedCourse, opener: HTMLButtonElement) {
    lastDestination = course.id;
    try {
      profileStorage.setItem(lastDestinationKey, course.id);
    } catch {
      // The save succeeded even if the last destination could not be recorded.
    }
    updateButton(opener, true);
    close();
    announcement.textContent = `Saved to ${course.title}.`;
    noticeTimer = window.setTimeout(clearNotice, 5500);
    refreshLibrary();
  }

  function showChanged(value: string, message: string) {
    confirm.checked = false;
    renderChoices(value);
    status.textContent = message;
    focusDestination();
  }

  dialog.querySelector('[data-close-save]')!.addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  destinations.addEventListener('change', (event) => {
    if (!(event.target instanceof HTMLInputElement) || event.target.name !== 'course-destination') return;
    confirm.checked = false;
    status.textContent = '';
    updateFields();
  });
  filter.addEventListener('input', () => {
    const previous = checkedDestination();
    filterChoices();
    const current = checkedDestination();
    if (previous !== current) {
      confirm.checked = false;
      status.textContent = '';
    } else if (current && options.contains(current)) {
      const choice = current.closest('.course-destination')!.getBoundingClientRect();
      const list = options.getBoundingClientRect();
      options.scrollTop += Math.min(0, choice.top - list.top - 4) + Math.max(0, choice.bottom - list.bottom + 4);
    }
    updateFields();
  });
  confirm.addEventListener('change', updateFields);
  title.addEventListener('input', () => {
    title.setCustomValidity('');
    updateFields();
  });
  filter.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const id = checkedDestination()?.value;
    if (!id || !selected || request || save.disabled) return;
    const { video, opener } = selected;
    status.textContent = '';

    try {
      if (id === newCourseValue) {
        const name = title.value.trim();
        if (!name) {
          title.setCustomValidity('Enter a course title.');
          title.reportValidity();
          return;
        }
        saved(saveImportedCourse(name, { kind: 'videos', videos: [video] }), opener);
        return;
      }

      const current = () => activeCourses().find((course) => course.id === id);
      let course = current();
      if (!course) return showChanged(id, 'This course is no longer in your library. Choose another course.');
      if (containsVideo(course, video.videoId)) return showChanged(id, 'Already saved in this course.');
      if (course.kind === 'playlist' && !confirm.checked) {
        return showChanged(id, 'This course uses a YouTube playlist. Confirm conversion to save the video.');
      }

      if (course.kind === 'playlist' && !course.videos) {
        const playlistId = course.playlistId;
        const active = new AbortController();
        request = active;
        setLoading(true);
        status.textContent = 'Loading videos from YouTube…';
        try {
          await refreshCourseDetails(course, { signal: active.signal });
        } catch {
          if (!active.signal.aborted) status.textContent = 'Couldn’t load the YouTube playlist. Try again.';
          return;
        } finally {
          if (request === active) {
            request = undefined;
            setLoading(false);
            updateFields();
          }
        }
        if (active.signal.aborted) return;
        course = current();
        if (!course || (course.kind === 'playlist' && course.playlistId !== playlistId)) {
          return showChanged(id, 'This course changed while the playlist was loading. Choose the course again.');
        }
        if (containsVideo(course, video.videoId)) {
          updateButton(opener, true);
          return showChanged(id, 'Already saved in this course.');
        }
        if (!course.videos) {
          status.textContent = 'Couldn’t load the YouTube playlist. Try again.';
          return;
        }
      }

      if (!saveEditedPlaylist(course, [...(course.videos ?? []), video])) {
        return showChanged(id, 'This course changed while saving. Review the destination and try again.');
      }
      saved(course, opener);
    } catch {
      status.textContent = 'Couldn’t save the video. Check that browser storage is available and try again.';
    }
  });

  return { attach, close, isOpen: () => dialog.open };
}
