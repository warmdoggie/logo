import unittest
from datetime import datetime, timezone, timedelta
from maintenance import select_images, select_stages

NOW = datetime(2026, 11, 27, tzinfo=timezone.utc)
FRAME = ['a' * 40, 'b' * 40]
HR = {'image': 'heci-hr:trial-123456789abc', 'release': '/srv/heci-hr/releases/trial-123456789abc', 'previous_release': '/srv/heci-hr/releases/abcdef0123456789'}

def image(name, tag, days=30):
    return {'Id': name, 'RepoTags': [tag], 'Created': (NOW - timedelta(days=days)).isoformat()}

class RetentionTests(unittest.TestCase):
    def setUp(self):
        self.images = [image('f', 'frame-app:' + FRAME[0]), image('fp', 'frame-app:' + FRAME[1]), image('h', HR['image']), image('hp', 'heci-hr:abcdef0123456789'), image('old', 'frame-app:' + 'c' * 40)]
        self.containers = [{'Image': 'f'}, {'Image': 'h'}]

    def select(self):
        return select_images(self.images, self.containers, '\n'.join(FRAME), HR, NOW)

    def test_preserves_running_and_actual_previous(self):
        self.assertEqual([i['Id'] for i in self.select()], ['old'])

    def test_numbered_hr_releases_preserve_current_and_previous(self):
        hr = dict(HR, image='heci-hr:hr27-593e095d1d96',
                  release='/srv/heci-hr/releases/hr27-593e095d1d96',
                  previous_release='/srv/heci-hr/releases/trial-39e461d4fc02')
        self.images[2:4] = [image('h', hr['image']), image('hp', 'heci-hr:trial-39e461d4fc02')]
        self.images.append(image('old-hr', 'heci-hr:hr26-123456789abc'))
        selected = select_images(self.images, self.containers, '\n'.join(FRAME), hr, NOW)
        self.assertEqual([i['Id'] for i in selected], ['old', 'old-hr'])

    def test_preserves_stopped_container_reference(self):
        self.containers.append({'Image': 'old'})
        self.assertEqual(self.select(), [])

    def test_missing_rollback_stops_cleanup(self):
        self.images = [i for i in self.images if i['Id'] != 'hp']
        with self.assertRaises(ValueError): self.select()

    def test_release_not_running_stops_cleanup(self):
        self.containers = [{'Image': 'f'}]
        with self.assertRaises(ValueError): self.select()

    def test_unknown_and_recent_images_kept(self):
        self.images += [image('unknown', 'redis:7'), image('new', 'heci-hr:trial-eeeeeeeeeeee', 1)]
        self.assertEqual([i['Id'] for i in self.select()], ['old'])

    def test_shared_unknown_tag_kept(self):
        self.images[-1]['RepoTags'].append('manual:keep')
        self.assertEqual(self.select(), [])

    def test_invalid_release_rejected(self):
        with self.assertRaises(ValueError): select_images(self.images, self.containers, '../bad', HR, NOW)

    def test_stages_keep_latest_two_and_seven_days(self):
        names = ['snapshot-20261101T000000Z', 'snapshot-20261102T000000Z', 'snapshot-20261103T000000Z', 'snapshot-20261126T000000Z']
        self.assertEqual(select_stages(names, NOW), names[:2])

    def test_stage_selection_ignores_manifests_and_unrelated_dirs(self):
        self.assertEqual(select_stages(['snapshot-success.json', 'snapshot-20261101T000000Z.json', 'release-archive'], NOW), [])

if __name__ == '__main__': unittest.main()
